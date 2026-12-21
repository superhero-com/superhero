import { API_BASE_URL } from '@/config';
import { apiErrorText, showText, type ShortsText } from './shorts-text';

export const SHORTS_API = API_BASE_URL.replace(/\/$/, '');
export class ShortsApiError extends Error {
  constructor(
    message: string | undefined,
    public status: number,
    public retryAfter?: string | null,
    readonly text: ShortsText = apiErrorText(status, message),
  ) {
    super(message || showText(text));
    this.name = 'ShortsApiError';
  }
}
export async function request<T>(
  path: string,
  body?: unknown,
  token?: string,
  options?: { keepalive?: boolean; timeout?: number; signal?: AbortSignal },
): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(`${SHORTS_API}/api/shorts${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(import.meta.env.DEV ? { 'X-Shorts-Local': '1' } : {}),
      ...(body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: form ? body : JSON.stringify(body),
    signal: options?.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(options?.timeout ?? 180000)])
      : AbortSignal.timeout(options?.timeout ?? 180000),
    keepalive: options?.keepalive,
  });
  if (!response.ok) {
    // A proxy can throttle a request before it reaches the JSON API.
    const error = await response.json().catch(() => null);
    throw new ShortsApiError(error?.message && String(error.message), response.status, response.headers?.get('Retry-After'));
  }
  return response.json() as Promise<T>;
}
