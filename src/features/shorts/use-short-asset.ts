import { useEffect, useState } from 'react';
import { useViewerAccess } from '../profile-images/useViewerAccess';
import { shortsMediaUrl } from './shorts-media';

export function useShortAsset(id: string, file: 'poster.jpg' | 'captions.vtt', flagged = false, enabled = true) {
  const { session } = useViewerAccess();
  const url = enabled ? shortsMediaUrl(id, file) : undefined;
  const [asset, setAsset] = useState<{ src: string; data: string; expiresAt: number }>();
  useEffect(() => {
    if (!flagged || !url || !session) return undefined;
    const controller = new AbortController();
    let data: string | undefined;
    const load = async () => {
      const result = await fetch(url, {
        headers: { Authorization: `Bearer ${session.token}` },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      const type = file === 'poster.jpg' ? 'image/jpeg' : 'text/vtt';
      if (!result.ok || result.headers.get('content-type')?.split(';')[0] !== type) return;
      const blob = await result.blob();
      if (controller.signal.aborted || session.expiresAt <= Date.now()) return;
      data = URL.createObjectURL(blob);
      setAsset({ src: url, data, expiresAt: session.expiresAt });
    };
    load().catch(() => {});
    return () => {
      controller.abort();
      if (data) URL.revokeObjectURL(data);
    };
  }, [url, flagged, session, file]);
  if (!flagged) return url;
  return asset && asset.src === url && asset.expiresAt === session?.expiresAt
    ? asset.data : undefined;
}
