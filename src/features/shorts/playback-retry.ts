import { retryAfterMs } from './request-retry';

// Keep backpressure recovery brief. A longer server delay requires an explicit
// retry instead of sending a request earlier than the server permits.
export const PLAYBACK_RETRY_WINDOW_MS = 30000;

export function playbackRetryDelay(status: number, header: string | null, attempt: number) {
  if (![429, 503].includes(status) || attempt >= 2) return null;
  const delay = Math.max(1000 * (2 ** attempt), retryAfterMs(header));
  return delay <= PLAYBACK_RETRY_WINDOW_MS ? delay : null;
}
