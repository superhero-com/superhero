import { ShortsApiError } from './api';
import { retryAfterMs } from './request-retry';
import type { Short } from './types';
import type { UploadSource } from './shorts-upload-policy';

export interface UploadSession {
  requestKey?: string;
  source?: UploadSource;
  id: string;
  parts: number[];
  partSize: number;
  transport?: 'direct-s3-v1';
  expires: number;
  complete: boolean;
  status: 'uploading' | 'queued' | 'processing' | 'ready' | 'failed';
  error?: string;
  video?: Short;
}

export function uploadResumeKey(api: string, network: string, contract: string, actor: string) {
  return `shorts.upload.${JSON.stringify([api, network, contract, actor])}`;
}

export function retryableUploadRead(error: unknown) {
  return error instanceof TypeError
    || (error instanceof DOMException && error.name === 'TimeoutError')
    || (error instanceof ShortsApiError && (error.status === 429 || error.status >= 500));
}

function wait(ms: number, signal: AbortSignal, wakeOnline = false) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      window.removeEventListener('online', finish);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    };
    timer = setTimeout(finish, ms);
    if (wakeOnline) window.addEventListener('online', finish);
    signal.addEventListener('abort', finish, { once: true });
  });
}

interface Recovery {
  signal: AbortSignal;
  assertCurrent: () => void;
  onReconnect: (waiting: boolean) => void;
}

/** Only replay reads or work tied to an existing upload ID. */
export async function recoverUpload<T>(
  operation: (retry: boolean) => Promise<T>,
  recovery: Recovery,
): Promise<T> {
  const { signal, assertCurrent, onReconnect } = recovery;
  let failures = 0;
  const deadline = Date.now() + 10 * 60 * 1000;
  for (;;) {
    signal.throwIfAborted();
    assertCurrent();
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await operation(failures > 0);
      assertCurrent();
      onReconnect(false);
      return result;
    } catch (error) {
      signal.throwIfAborted();
      assertCurrent();
      const timeout = error instanceof ShortsApiError && error.status === 408;
      if (!retryableUploadRead(error) && !timeout) throw error;
      const hint = error instanceof ShortsApiError ? retryAfterMs(error.retryAfter) : 0;
      const delay = Math.max(hint, Math.min(1000 * 2 ** failures, 15000));
      if (Date.now() + delay > deadline) throw error;
      failures += 1;
      onReconnect(true);
      // Probe even if the browser misses the online event. Respect server backoff.
      // eslint-disable-next-line no-await-in-loop
      await wait(delay, signal, !hint);
    }
  }
}

export async function transferUpload(initial: UploadSession, file: Blob, options: Recovery & {
  read: () => Promise<UploadSession>;
  send: (index: number, part: Blob) => Promise<void>;
  finish: () => Promise<UploadSession>;
  progress: (percent: number) => void;
}) {
  const { partSize } = initial;
  const count = Math.ceil(file.size / partSize);
  const size = (index: number) => Math.min(partSize, file.size - index * partSize);
  let session = initial;
  const report = (current: UploadSession) => {
    const bytes = current.complete ? file.size
      : current.parts.reduce((sum, index) => sum + size(index), 0);
    options.progress(Math.floor((bytes / file.size) * 100));
  };
  while (session.status === 'uploading') {
    const snapshot = session;
    // Reconcile an ambiguous PUT, completion or finish against the same job first.
    // eslint-disable-next-line no-await-in-loop
    session = await recoverUpload(async (retry) => {
      const current = retry ? await options.read() : snapshot;
      options.assertCurrent();
      if (current.status !== 'uploading') return current;
      report(current);
      let index = 0;
      while (index < count && current.parts.includes(index)) index += 1;
      if (current.complete || index === count) {
        const finished = await options.finish();
        if (finished.status === 'uploading') throw new Error('The upload was not accepted. Please retry.');
        return finished;
      }
      const offset = index * partSize;
      await options.send(index, file.slice(offset, offset + size(index)));
      return { ...current, parts: [...current.parts, index] };
    }, options);
  }
  return session;
}

/** Follow an accepted server job; status reads never resubmit preparation or publication. */
export async function waitForPreparedShort(initial: UploadSession, options: {
  uploadId: string;
  read: () => Promise<UploadSession>;
  assertCurrent: () => void;
  onStatus: (status: UploadSession['status']) => void;
  signal: AbortSignal;
  timeoutMs?: number;
  intervalMs?: number;
}): Promise<Short> {
  const deadline = Date.now() + (options.timeoutMs ?? 600000);
  let session = initial;
  let failures = 0;
  for (;;) {
    options.signal.throwIfAborted();
    options.assertCurrent();
    if (session.id !== options.uploadId) throw new Error('Upload status did not match your video. Please refresh Studio.');
    if (session.status === 'ready' && session.complete && session.video?.id === initial.id) return session.video;
    if (session.status === 'failed') throw new Error(session.error || 'We could not prepare this video. Please try again.');
    if (!['queued', 'processing'].includes(session.status)) throw new Error('Your upload has not finished. Please try again.');
    if (Date.now() >= deadline) throw new Error('Your video is saved and is still being prepared. You can return to this upload to continue.');
    options.onStatus(session.status);
    // Retry only status reads. Preparation and publication remain explicit actions.
    // eslint-disable-next-line no-await-in-loop
    await wait(Math.min((options.intervalMs ?? 1000) * 2 ** failures, 5000, deadline - Date.now()), options.signal);
    options.assertCurrent();
    try {
      // eslint-disable-next-line no-await-in-loop
      session = await options.read();
      failures = 0;
    } catch (error) {
      options.signal.throwIfAborted();
      options.assertCurrent();
      failures += 1;
      if (!retryableUploadRead(error) || failures >= 5) throw error;
    }
  }
}
