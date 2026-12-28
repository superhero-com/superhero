import { imageRequest, imageReference } from '@/features/profile-images/api';
import { uploadProfileImage } from '@/features/profile-images/direct-upload';
import type { ImageSession } from '@/features/profile-images/api';

export type PostImageStep = 'compressing' | 'uploading' | 'preparing';

/** Uploads the images of one post and attaches them. Returns the references the post carries. */
export async function uploadPostImages(images: (() => Promise<Blob>)[], {
  session, check, signal, onProgress,
}: {
  session: ImageSession;
  /** Throws once the upload should stop, e.g. after a wallet switch. */
  check: () => void;
  signal: AbortSignal;
  onProgress: (index: number, step: PostImageStep) => void;
}): Promise<string[]> {
  const cids: string[] = [];
  // Upload sequentially within the server admission limit.
  // eslint-disable-next-line no-restricted-syntax
  for (const [index, read] of images.entries()) {
    check();
    onProgress(index, 'compressing');
    // eslint-disable-next-line no-await-in-loop
    const blob = await read();
    check(); onProgress(index, 'uploading');
    // eslint-disable-next-line no-await-in-loop
    const cid = await uploadProfileImage(
      blob,
      'post',
      session.address,
      session.token,
      check,
      () => onProgress(index, 'preparing'),
      signal,
    );
    cids.push(cid);
  }
  check();
  const unique = [...new Set(cids)];
  const result = await imageRequest<{ media: string[] }>('/attachments', { cids: unique }, session.token, signal);
  check();
  if (!Array.isArray(result.media) || result.media.length !== unique.length
    || result.media.some((reference, index) => reference !== imageReference(unique[index]))) throw new Error('Invalid image attachment response.');
  return result.media;
}
