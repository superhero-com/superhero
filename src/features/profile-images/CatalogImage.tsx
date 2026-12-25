import { useEffect, useState } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import { useViewerAccess } from './useViewerAccess';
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
  const { session } = useViewerAccess();
  const [privateUrl, setPrivateUrl] = useState<string>();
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
    let objectUrl: string | undefined;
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
          if (visibility === 'hidden' && session) {
            // Only send a signed viewing session to our configured catalog.
            const media = await fetch(url, {
              headers: { Authorization: `Bearer ${session.token}` },
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
              credentials: 'omit',
              redirect: 'error',
              cache: 'no-store',
            });
            if (!media.ok || media.headers.get('content-type')?.split(';')[0] !== 'image/webp') return;
            const data = await media.blob();
            if (controller.signal.aborted || session.expiresAt <= Date.now()) return;
            objectUrl = URL.createObjectURL(data);
            setPrivateUrl(objectUrl);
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
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [failed, retried, src, session]);

  if (failed && !privateUrl) {
    return fallback ?? (
      <span className="flex min-h-20 w-full items-center justify-center rounded-lg bg-white/5 text-white/40" aria-hidden="true">
        <ImageOff size={22} />
      </span>
    );
  }
  return (
    <img
      {...props}
      src={privateUrl || src}
      alt={props.alt ?? ''}
      onError={() => {
        if (privateUrl) { setPrivateUrl(undefined); setRetried(true); }
        setFailed(true);
        onUnavailable?.();
      }}
    />
  );
};

export const CatalogImage = ({ src, ...props }: Props) => {
  const { session } = useViewerAccess();
  if (!src) return props.fallback ?? null;
  return <ImageAttempt key={`${src}:${session?.expiresAt || 0}`} src={src} {...props} />;
};
