import { useEffect, useRef } from 'react';
import { useLocation, type RouteObject } from 'react-router-dom';
import { toRoutePattern } from './routePattern';
import { pageViewEvents } from './pageViewEvents';
import { setJourneyPage, track } from './client';
import { useAnalyticsConsent } from './consent';
import { createPageEngagement, type PageEngagement } from './engagement';

/**
 * Mount once at the app root. Sends `page_view` with the route pattern on every route change,
 * plus `profile_view` / `token_view` on those pages. Only the pattern is used, never the path.
 * Also watches each page view for engagement and links that leave (see `engagement.ts`).
 */
export function useJourneyPageViews(routes: RouteObject[]): void {
  const { pathname, search } = useLocation();
  // Re-run when the visitor opts in, so the page they said yes on is counted. Before that,
  // `track` drops every event.
  const [consent] = useAnalyticsConsent();
  const engagement = useRef<PageEngagement | null>(null);
  useEffect(() => {
    try {
      engagement.current = createPageEngagement(window, (name) => track(name));
    } catch {
      engagement.current = null;
    }
    return () => {
      engagement.current?.stop();
      engagement.current = null;
    };
  }, []);
  useEffect(() => {
    try {
      const pattern = toRoutePattern(pathname, routes);
      setJourneyPage(pattern);
      pageViewEvents(pattern).forEach((name) => track(name, { page: pattern }));
      engagement.current?.pageView();
    } catch {
      // never break navigation
    }
  }, [pathname, routes, consent]);

  // The wallet app sends a deep-link connect back with these params (deepLinkWalletConnect);
  // the modal that started it is gone by then, and only this hook is mounted exactly once.
  // That return is always a page load, so only the landing URL counts: Back to it is no connect.
  const landingSearch = useRef(search);
  useEffect(() => {
    const params = new URLSearchParams(landingSearch.current);
    if (params.get('address')?.startsWith('ak_') && params.get('networkId')) {
      track('wallet_connected');
    }
  }, []);
}
