import { useEffect, useState } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import { imageUrl } from './api';

type Props = Omit<ComponentPropsWithoutRef<'img'>, 'src' | 'onError' | 'srcSet'> & {
  src: string;
  fallback?: ReactNode;
  onUnavailable?: () => void;
};

// The server withholds bytes until clearance. Only failed image requests need
// a status lookup, so ordinary feed reads still cost one image request.
const ImageAttempt = ({
  src, fallback, onUnavailable, ...props
}: Props) => {
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);

  useEffect(() => {
    if (!failed || retried) return undefined;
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
          const { visibility } = await response.json();
          if (controller.signal.aborted) return;
          if (visibility === 'visible') {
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
    return () => { controller.abort(); clearTimeout(timer); };
  }, [failed, retried, src]);

  if (failed) {
    return fallback ?? (
      <span className="flex min-h-20 w-full items-center justify-center rounded-lg bg-white/5 text-white/40" aria-hidden="true">
        <ImageOff size={22} />
      </span>
    );
  }
  return (
    <img
      {...props}
      src={src}
      alt={props.alt ?? ''}
      onError={() => {
        setFailed(true);
        onUnavailable?.();
      }}
    />
  );
};

export const CatalogImage = ({ src, ...props }: Props) => (
  <ImageAttempt key={src} src={src} {...props} />
);
