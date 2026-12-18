import type { Short } from './types';
import { retryableUploadRead } from './shorts-upload-session';
import { ShortsError } from './shorts-text';

export class PublicationReviewPending extends ShortsError {
  constructor() {
    super('errors.publicationQueued');
    this.name = 'PublicationReviewPending';
  }
}

export function publicationProgress(video: Short) {
  if (video.publicationStatus === 'withdrawn' || video.moderation === 'rejected' || video.guidelines?.status === 'ineligible') return 'failed';
  if (video.publicationRequest === 'cancelled' || video.publicationRequest === 'reverted') return 'failed';
  if (video.publicationStatus === 'published') return 'published';
  if (video.publicationRequest === 'signed') {
    if (video.publicationExecution === 'ok') return 'registered';
    if (video.publicationExecution === 'error' || video.publicationExecution === 'revert') return 'failed';
  }
  if (video.publicationPending && video.publicationRequest === 'reviewing') return 'reviewing';
  return 'waiting';
}

/** Read the durable request before submitting. Only the first explicit action can enqueue. */
export async function publishAndWait(id: string, options: {
  read: () => Promise<Short>;
  submit: () => Promise<Short>;
  assertCurrent: () => void;
  signal: AbortSignal;
  onWaiting: () => void;
  timeoutMs?: number;
  intervalMs?: number;
}): Promise<Short> {
  const check = () => { options.signal.throwIfAborted(); options.assertCurrent(); };
  const validate = (video: Short) => {
    check();
    if (video.id !== id) throw new ShortsError('errors.publicationMismatch');
    return video;
  };
  check();
  let video = validate(await options.read());
  if (video.publicationStatus === 'published') return video;
  if (!video.publicationRequest) {
    try { video = validate(await options.submit()); } catch (error) {
      check();
      if (!retryableUploadRead(error)) throw error;
      video = validate(await options.read());
      if (!video.publicationRequest && video.publicationStatus !== 'published') throw error;
    }
  }
  const deadline = Date.now() + (options.timeoutMs ?? 1200000);
  let failures = 0;
  for (;;) {
    check();
    const progress = publicationProgress(video);
    if (progress === 'registered' || progress === 'published') return video;
    if (progress === 'reviewing') throw new PublicationReviewPending();
    if (progress === 'failed') throw new ShortsError('errors.publicationFailed');
    if (Date.now() >= deadline) throw new ShortsError('errors.publicationPending');
    options.onWaiting();
    check();
    // eslint-disable-next-line no-await-in-loop
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const abort = () => { clearTimeout(timer); reject(options.signal.reason); };
      timer = setTimeout(() => { options.signal.removeEventListener('abort', abort); resolve(); }, Math.min(options.intervalMs ?? 3000, deadline - Date.now()));
      options.signal.addEventListener('abort', abort, { once: true });
    });
    check();
    try {
      // eslint-disable-next-line no-await-in-loop
      video = validate(await options.read());
      failures = 0;
    } catch (error) {
      check(); failures += 1;
      if (!retryableUploadRead(error) || failures >= 5) throw error;
    }
  }
}
