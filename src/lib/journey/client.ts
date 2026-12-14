import { API_BASE_URL } from '@/config';
import type { JourneyEvent } from './events';
import { createJourneyTracker, JOURNEY_PATH, type JourneyTracker } from './tracker';
import { hasAnalyticsConsent, subscribeAnalyticsConsent } from './consent';
import { linkOpenEvent } from './engagement';

let tracker: JourneyTracker | null = null;

function isTestOrServer(): boolean {
  if (typeof window === 'undefined') return true;
  const env = (import.meta as any)?.env;
  return env?.MODE === 'test' || !!env?.VITEST;
}

function getTracker(): JourneyTracker {
  if (!tracker) {
    const env = (import.meta as any)?.env ?? {};
    tracker = createJourneyTracker({
      endpoint: API_BASE_URL ? `${API_BASE_URL}${JOURNEY_PATH}` : null,
      envFlag: env.VITE_JOURNEY_ANALYTICS,
      disabled: isTestOrServer(),
      hasConsent: hasAnalyticsConsent,
    });
    const created = tracker;
    // A "no" (or a "no" from another tab) drops what is still waiting to be sent.
    subscribeAnalyticsConsent(() => {
      if (!hasAnalyticsConsent()) created.discard();
    });
  }
  return tracker;
}

/**
 * Record one journey step. Call it at the success point of an action, never before.
 * Never pass anything that identifies a person, wallet, token or post: the only inputs are
 * the step name and (optionally) a route pattern. Never throws, never blocks.
 */
export function track(name: JourneyEvent, opts?: { page?: string }): void {
  try {
    getTracker().track(name, opts);
  } catch {
    // analytics must never break the app
  }
}

/**
 * Record that a link is being opened from code (`window.open`, a share button): another site
 * counts as `outbound_click`, a page of this app in a new tab as `new_tab_open`, anything else
 * nothing. The URL itself is never recorded.
 */
export function trackLinkOpen(href: string, newTab = true): void {
  try {
    if (typeof window === 'undefined') return;
    const name = linkOpenEvent(href, newTab, window.location);
    if (name) getTracker().track(name);
  } catch {
    // ignore
  }
}

/** Remember the current route pattern; events default to it. */
export function setJourneyPage(pattern: string): void {
  try {
    getTracker().setPage(pattern);
  } catch {
    // ignore
  }
}

/**
 * Whether asking for consent makes sense here: an API is configured, the build has analytics
 * on, and the browser sends neither Do Not Track nor Global Privacy Control. Where any of those
 * says no, nothing would be recorded anyway, so the question is not asked.
 */
export function canAskForAnalyticsConsent(): boolean {
  try {
    return getTracker().isEnabled();
  } catch {
    return false;
  }
}
