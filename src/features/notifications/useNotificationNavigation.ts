import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** `path` as a path of this origin, or null for anything that would leave it. */
function sameOriginPath(path: string): string | null {
  try {
    const url = new URL(path, window.location.origin);
    // `//host/x` is same-origin here but resolves off it once it is a link.
    if (url.origin !== window.location.origin || url.pathname.startsWith('//')) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

/**
 * Routes a notification click in this tab when the notifications worker asks
 * (`askToNavigate` in public/notifications-sw.js), and answers that it did.
 */
export function useNotificationNavigation(): void {
  const navigate = useNavigate();
  useEffect(() => {
    const container = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
    if (typeof container?.addEventListener !== 'function') return undefined;
    const onMessage = (event: MessageEvent) => {
      const message = event.data as { type?: unknown; path?: unknown } | null;
      const answer = event.ports?.[0];
      if (!answer || message?.type !== 'superhero:navigate' || typeof message.path !== 'string') {
        return;
      }
      const path = sameOriginPath(message.path);
      if (path === null) return;
      navigate(path);
      answer.postMessage(true);
    };
    container.addEventListener('message', onMessage);
    return () => container.removeEventListener('message', onMessage);
  }, [navigate]);
}
