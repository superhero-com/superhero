import { sha256 as incrementalSha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { request, ShortsApiError } from './api';
import { retryAfterMs, waitForRetry } from './request-retry';
import { ORIGINAL_UPLOAD_MAX_BYTES, UPLOAD_PART_BYTES } from './shorts-upload-policy';
import { ShortsError } from './shorts-text';

export async function hashUploadFile(file: Blob, assertCurrent: () => unknown) {
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > ORIGINAL_UPLOAD_MAX_BYTES) throw new Error('Invalid video size.');
  const hash = incrementalSha256.create();
  try {
    for (let offset = 0; offset < file.size; offset += UPLOAD_PART_BYTES) {
      assertCurrent();
      const end = Math.min(file.size, offset + UPLOAD_PART_BYTES);
      // eslint-disable-next-line no-await-in-loop -- Keep only one source chunk in memory.
      const chunk = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      assertCurrent();
      if (chunk.byteLength !== end - offset) throw new ShortsError('errors.fileChangedReading');
      hash.update(chunk);
    }
    return bytesToHex(hash.digest());
  } finally { hash.destroy(); }
}

export interface UploadEncryption {
  key: string;
  iv: string;
  aad: string;
  sha256: string;
  bytes: number;
}
interface UploadPermission {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: number;
}
const hex = (value: string) => new Uint8Array(
  value.match(/../g)!.map((byte) => parseInt(byte, 16)),
);
export const uploadHash = async (bytes: ArrayBuffer) => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  (byte) => byte.toString(16).padStart(2, '0'),
).join('');

/** Match the worker's SHPRIV02 envelope, with an object-scoped key (never a master key). */
export async function encryptUploadPart(part: Blob, encryption: UploadEncryption) {
  if (encryption.bytes !== part.size || part.size < 1 || part.size > 1024 * 1024
    || !/^[a-f0-9]{64}$/.test(encryption.key) || !/^[a-f0-9]{24}$/.test(encryption.iv)
    || !/^[a-f0-9]{64}$/.test(encryption.sha256) || encryption.aad.length > 2048) {
    throw new ShortsError('common:shorts.invalidUploadPermission');
  }
  const plain = await part.arrayBuffer();
  if (await uploadHash(plain) !== encryption.sha256) throw new ShortsError('common:shorts.fileChanged');
  const key = await crypto.subtle.importKey('raw', hex(encryption.key), 'AES-GCM', false, ['encrypt']);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({
    name: 'AES-GCM',
    iv: hex(encryption.iv),
    tagLength: 128,
    additionalData: Uint8Array.from(atob(encryption.aad), (char) => char.charCodeAt(0)),
  }, key, plain));
  return new Blob([new TextEncoder().encode('SHPRIV02'), hex(encryption.iv),
    encrypted.slice(-16), encrypted.slice(0, -16)], { type: 'application/octet-stream' });
}

interface PartUploadOptions {
  token: () => string;
  signal: AbortSignal;
}

async function retryPartRequest<T>(
  operation: () => Promise<T>,
  options: PartUploadOptions,
): Promise<T> {
  let waited = 0;
  for (let attempt = 0; ; attempt += 1) {
    options.signal.throwIfAborted();
    options.token();
    try {
      // eslint-disable-next-line no-await-in-loop
      return await operation();
    } catch (error) {
      options.signal.throwIfAborted();
      options.token();
      const apiError = error instanceof ShortsApiError ? error : undefined;
      const status = apiError?.status;
      const busy = status === 429 || status === 503;
      const transient = busy || error instanceof TypeError
        || (error instanceof DOMException && error.name === 'TimeoutError')
        || (status !== undefined && [403, 408, 409, 500, 502, 504].includes(status));
      if (!transient || attempt >= (busy ? 5 : 2)) throw error;
      const backoff = (busy ? 1000 : 250) * (2 ** attempt);
      const delay = Math.max(backoff, retryAfterMs(apiError?.retryAfter))
        + Math.floor(Math.random() * (backoff / 4));
      if (waited + delay > 60000) throw error;
      waited += delay;
      // eslint-disable-next-line no-await-in-loop
      await waitForRetry(delay, options.signal);
    }
  }
}

export async function uploadDirectPart(
  id: string,
  index: number,
  part: Blob,
  options: PartUploadOptions,
) {
  const path = `/uploads/${encodeURIComponent(id)}/parts/${index}`;
  const control = { signal: options.signal, timeout: 15000 };
  const sha256 = await uploadHash(await part.arrayBuffer());
  const prepare = () => request<UploadEncryption>(`${path}/prepare`, { sha256 }, options.token(), control);
  const encryption = await retryPartRequest(prepare, options);
  const body = await encryptUploadPart(part, encryption);
  const checksum = await uploadHash(await body.arrayBuffer());
  await retryPartRequest(async () => {
    const permission = await request<UploadPermission>(`${path}/authorize`, { checksum }, options.token(), control);
    const url = new URL(permission.url);
    if ((url.protocol !== 'https:' && !(import.meta.env.DEV && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))
      || url.username || url.password || permission.method !== 'PUT' || permission.expiresAt <= Date.now()) {
      throw new ShortsError('errors.uploadPermissionUnavailable');
    }
    options.token();
    // Never send Studio credentials to storage or follow a redirect.
    const response = await fetch(url.href, {
      method: 'PUT',
      body,
      headers: permission.headers,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([options.signal, AbortSignal.timeout(120000)]),
    });
    // Only the API's HEAD validation can accept a retry after a lost response.
    if (!response.ok && response.status !== 412) {
      await response.body?.cancel();
      throw new ShortsApiError(undefined, response.status, response.headers.get('Retry-After'), { key: 'errors.uploadInterrupted' });
    }
    await response.body?.cancel();
  }, options);
  await retryPartRequest(() => request(`${path}/complete`, {}, options.token(), control), options);
}
