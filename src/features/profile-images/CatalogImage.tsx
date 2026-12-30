import { useEffect, useState } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import { useViewerAccess } from './useViewerAccess';
import { imageUrl } from './api';

type Props = Omit<ComponentPropsWithoutRef<'img'>, 'src' | 'onError' | 'srcSet'> & {
  src: string;
  nsfw?: boolean;
  fallback?: ReactNode;
  onUnavailable?: () => void;
};

// Profile metadata already includes the flag. Portable article and post
// references carry only a CID, so try the safe rendition first. A status
// lookup is only necessary for a pending, flagged or unavailable image.
const ImageAttempt = ({
  src, nsfw, fallback, onUnavailable, ...props
}: Props) => {
  const { showNsfw } = useViewerAccess();
  const [flagged, setFlagged] = useState(false);
  const restricted = nsfw || flagged || /\/nsfw-(image|thumb)\.webp([?#]|$)/.test(src);
  const hidden = restricted && !showNsfw;
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);

  useEffect(() => {
    if (!failed || retried || restricted) return undefined;
    const url = imageUrl(src);
    if (!url) return undefined;
    const status = new URL('status', url);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let delay = 5000;
    const check = async () => {
      try {
        const response = await fetch(status, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
        });
        if (response.ok) {
          const result = await response.json();
          const { visibility } = result;
          if (controller.signal.aborted) return;
          if (visibility === 'visible') {
            setFlagged(result.nsfw === true);
            setRetried(true);
            setFailed(false);
            return;
          }
          if (visibility !== 'pending') return;
        } else if (response.status < 500 && response.status !== 429) return;
      } catch {
        // Stay on the placeholder while the connection recovers.
      }
      if (controller.signal.aborted) return;
      timer = setTimeout(check, delay);
      delay = Math.min(60000, delay * 2);
    };
    check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [failed, retried, src, restricted]);

  useEffect(() => {
    if (hidden) onUnavailable?.();
  }, [hidden, onUnavailable]);

  const safeUrl = imageUrl(src);
  const flaggedUrl = restricted && safeUrl
    ? safeUrl.replace(/\/(image|thumb)\.webp$/, '/nsfw-$1.webp') : undefined;
  if (failed || hidden || (restricted && !flaggedUrl)) {
    return fallback ?? (
      <span className="flex min-h-20 w-full items-center justify-center rounded-lg bg-white/5 text-white/40" aria-hidden="true">
        <ImageOff size={22} />
      </span>
    );
  }
  return (
    <img
      {...props}
      src={flaggedUrl || safeUrl || src}
      alt={props.alt ?? ''}
      onError={() => {
        setFailed(true);
        onUnavailable?.();
      }}
    />
  );
};

export const CatalogImage = ({ src, ...props }: Props) => {
  if (!src) return props.fallback ?? null;
  return <ImageAttempt key={src} src={src} {...props} />;
};
