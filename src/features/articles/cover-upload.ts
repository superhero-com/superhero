import { MediaAccessError } from '@/features/profile-images/media-access';
import { imageReference, imageRequest } from '@/features/profile-images/api';
import { uploadProfileImage } from '@/features/profile-images/direct-upload';
import type { ImageSession } from '@/features/profile-images/api';

export type CoverStage = 'signing' | 'uploading' | 'processing';
export type CoverProgress = { stage: CoverStage; percent: number };

/**
 * Uploads an article image (cover or inline) the same way as a post image
 * (encrypted parts, the Shorts protocol), keeps it with `/attachments` so
 * cleanup leaves it alone while the draft waits, and returns its reference
 * (`ipfs:superhero:images:<cid>`), the form the article document needs.
 */
export async function uploadArticleImage(
  blob: Blob,
  options: {
    authenticate: () => Promise<ImageSession>;
    isCurrent: (address: string) => boolean;
    onProgress: (progress: CoverProgress) => void;
    signal: AbortSignal;
  },
): Promise<string> {
  const { onProgress, signal } = options;
  onProgress({ stage: 'signing', percent: 5 });
  const session = await options.authenticate();
  signal.throwIfAborted();
  const check = () => {
    if (!options.isCurrent(session.address)) throw new MediaAccessError('changed');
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
  return imageReference(cid);
}
