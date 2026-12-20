import { imageReference, imageRequest, imageUrl } from '@/features/profile-images/api';
import { uploadProfileImage } from '@/features/profile-images/direct-upload';
import type { ImageSession } from '@/features/profile-images/api';
import { ARTICLES_DEMO } from './config';

export type CoverStage = 'signing' | 'uploading' | 'processing';
export type CoverProgress = { stage: CoverStage; percent: number };

/**
 * Uploads a cropped cover the same way as a post image (encrypted parts, the
 * Shorts protocol), keeps it with `/attachments` so cleanup leaves it alone,
 * and returns its https URL.
 */
export async function uploadArticleCover(
  blob: Blob,
  options: {
    authenticate: () => Promise<ImageSession>;
    isCurrent: (address: string) => boolean;
    onProgress: (progress: CoverProgress) => void;
    signal: AbortSignal;
  },
): Promise<string> {
  const { onProgress, signal } = options;
  if (ARTICLES_DEMO) {
    const { demoUploadCover } = await import('./demo/store');
    return demoUploadCover(blob, (stage) => onProgress({ stage, percent: stage === 'uploading' ? 40 : 85 }), signal);
  }
  onProgress({ stage: 'signing', percent: 5 });
  const session = await options.authenticate();
  signal.throwIfAborted();
  const check = () => {
    if (!options.isCurrent(session.address)) throw new Error('Your wallet changed. Please try again.');
  };
  onProgress({ stage: 'uploading', percent: 10 });
  const cid = await uploadProfileImage(
    blob,
    'post',
    session.address,
    session.token,
    check,
    () => onProgress({ stage: 'processing', percent: 85 }),
    signal,
    (done, total) => onProgress({ stage: 'uploading', percent: 10 + Math.round((70 * done) / Math.max(1, total)) }),
  );
  check();
  const kept = await imageRequest<{ media: string[] }>('/attachments', { cids: [cid] }, session.token, signal);
  if (!Array.isArray(kept.media) || kept.media[0] !== imageReference(cid)) throw new Error('Invalid image attachment response.');
  const url = imageUrl(imageReference(cid), 'full');
  if (!url || !/^https:/i.test(url)) throw new Error('Invalid cover address.');
  return url;
}
