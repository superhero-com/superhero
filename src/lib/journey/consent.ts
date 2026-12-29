/**
 * The visitor's answer to "may we record usage statistics?".
 *
 * Opt-in: until the visitor says yes, nothing is recorded or sent. The answer is the only
 * thing kept on the device, so the question is not asked again on every page load. It holds
 * no identifier: just `granted` or `denied`. Where storage is blocked (private windows,
 * blocked site data) the answer lasts for this page load only.
 */
import { useCallback, useSyncExternalStore } from 'react';

// A local design preview can exercise the UI with the tracker disabled.
// A preview answer must never opt a visitor in on a subsequent live build.
export const CONSENT_PREVIEW = import.meta.env.DEV
  && import.meta.env.VITE_JOURNEY_ANALYTICS === 'false'
  && import.meta.env.VITE_PREVIEW_ANALYTICS_CONSENT === 'true';
export const ANALYTICS_CONSENT_KEY = CONSENT_PREVIEW
  ? 'sh:analytics-consent-preview' : 'sh:analytics-consent';

export type AnalyticsConsent = 'granted' | 'denied';
/** `unset` = not asked yet, or asked and closed without an answer. */
export type AnalyticsConsentState = AnalyticsConsent | 'unset';

const listeners = new Set<() => void>();
// Answer given on this page load. Wins over storage, so a failed write still holds.
let sessionAnswer: AnalyticsConsent | null = null;

function readStored(): AnalyticsConsent | null {
  try {
    const value = window.localStorage.getItem(ANALYTICS_CONSENT_KEY);
    return value === 'granted' || value === 'denied' ? value : null;
  } catch {
    return null;
  }
}

export function getAnalyticsConsent(): AnalyticsConsentState {
  if (typeof window === 'undefined') return 'unset';
  return sessionAnswer ?? readStored() ?? 'unset';
}

export function hasAnalyticsConsent(): boolean {
  return !CONSENT_PREVIEW && getAnalyticsConsent() === 'granted';
}

function notify(): void {
  listeners.forEach((listener) => {
    try { listener(); } catch { /* a listener must not stop the others */ }
  });
}

export function setAnalyticsConsent(value: AnalyticsConsent): void {
  sessionAnswer = value;
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, value);
  } catch {
    // Storage blocked: the answer still holds until the page reloads.
  }
  notify();
}

/** Forget the answer, so the question is asked again. Nothing is recorded until it is. */
export function clearAnalyticsConsent(): void {
  sessionAnswer = null;
  try {
    window.localStorage.removeItem(ANALYTICS_CONSENT_KEY);
  } catch {
    // nothing stored to remove
  }
  notify();
}

export function subscribeAnalyticsConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Another tab answered: follow it, so a "no" in one tab stops recording in all of them.
if (typeof window !== 'undefined') {
  try {
    window.addEventListener('storage', (event) => {
      if (event.key !== ANALYTICS_CONSENT_KEY) return;
      sessionAnswer = null;
      notify();
    });
  } catch {
    // no cross-tab sync; each tab still reads storage on load
  }
}

const getServerSnapshot = (): AnalyticsConsentState => 'unset';

export function useAnalyticsConsent(): [AnalyticsConsentState, (value: AnalyticsConsent) => void] {
  const consent = useSyncExternalStore(
    subscribeAnalyticsConsent,
    getAnalyticsConsent,
    getServerSnapshot,
  );
  const set = useCallback((value: AnalyticsConsent) => setAnalyticsConsent(value), []);
  return [consent, set];
}

/** Test hook: forget the answer given on this page load. */
export function resetAnalyticsConsentForTests(): void {
  sessionAnswer = null;
  notify();
}
