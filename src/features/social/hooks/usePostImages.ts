import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { useImageSession } from '@/features/profile-images/useImageSession';
import { AccountChangedError } from '@/utils/pinSigner';
import { uploadPostImages } from '../utils/uploadPostImages';
import { compressPostImage, MAX_POST_IMAGES, validatePostImage } from '../utils/postImages';

interface Attachment { id: string; file: File; preview: string; compressed?: Blob }

async function compressed(item: Attachment): Promise<Blob> {
  const attachment = item;
  attachment.compressed ??= await compressPostImage(item.file);
  return attachment.compressed;
}

export function usePostImages() {
  const { authenticate, activeAccount, current } = useImageSession('post');
  const [images, setImages] = useState<Attachment[]>([]);
  const selected = useRef<Attachment[]>([]);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const operation = useRef<AbortController | null>(null);
  const reset = useCallback(() => {
    operation.current?.abort();
    selected.current.forEach((item) => URL.revokeObjectURL(item.preview));
    selected.current = [];
    setImages([]); setError(''); setProgress('');
  }, []);
  // A visitor may attach local files before choosing a signing wallet.
  // Keep those previews on first connection, but never carry them to another wallet.
  const previous = useRef(activeAccount);
  useEffect(() => {
    if (previous.current && previous.current !== activeAccount) reset();
    previous.current = activeAccount;
  }, [activeAccount, reset]);
  useEffect(() => reset, [reset]);

  const select = (files: File[], otherCount = 0) => {
    if (operation.current || !files.length) return;
    setError('');
    try {
      if (selected.current.length + files.length + otherCount > MAX_POST_IMAGES) throw new Error('Attach up to four images per post.');
      files.forEach(validatePostImage);
      selected.current = [...selected.current, ...files.map((file) => ({
        id: crypto.randomUUID(), file, preview: URL.createObjectURL(file),
      }))];
      setImages([...selected.current]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not open this image.'); }
  };
  const remove = (id: string) => {
    if (operation.current) return;
    selected.current
      .filter((item) => item.id === id)
      .forEach((item) => URL.revokeObjectURL(item.preview));
    selected.current = selected.current.filter((item) => item.id !== id);
    setImages([...selected.current]); setError('');
  };
  const prepare = async (): Promise<string[]> => {
    if (!selected.current.length) return [];
    if (!activeAccount || current.current !== activeAccount) throw new AccountChangedError();
    if (operation.current) throw new Error('Your images are already uploading.');
    const controller = new AbortController(); operation.current = controller;
    const address = activeAccount;
    const checkAccount = () => {
      if (current.current !== address) throw new AccountChangedError();
    };
    const check = () => { checkAccount(); controller.signal.throwIfAborted(); };
    try {
      setProgress('Approve image uploads in your wallet…');
      const session = await authenticate(); check();
      const batch = [...selected.current];
      return await uploadPostImages(batch.map((item) => () => compressed(item)), {
        session,
        check,
        signal: controller.signal,
        onProgress: (index, step) => setProgress(`Image ${index + 1} of ${batch.length}: ${step}…`),
      });
    } catch (cause) {
      // A switch aborts the upload, which then fails with the browser's own words.
      checkAccount();
      throw cause;
    } finally {
      if (operation.current === controller) { operation.current = null; setProgress(''); }
    }
  };
  /** The files as they would be uploaded, to keep on this device until the post is published. */
  const compress = () => Promise.all(selected.current.map(compressed));
  return {
    images, error, progress, select, remove, reset, prepare, compress,
  };
}
