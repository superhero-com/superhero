import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  ANALYTICS_CONSENT_KEY,
  clearAnalyticsConsent,
  getAnalyticsConsent,
  hasAnalyticsConsent,
  resetAnalyticsConsentForTests,
  setAnalyticsConsent,
  subscribeAnalyticsConsent,
  useAnalyticsConsent,
} from '../consent';

describe('analytics consent', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAnalyticsConsentForTests();
  });
  afterEach(() => {
    window.localStorage.clear();
    resetAnalyticsConsentForTests();
  });

  it('keeps a preview choice separate from permission to record usage', async () => {
    vi.stubEnv('VITE_JOURNEY_ANALYTICS', 'false');
    vi.stubEnv('VITE_PREVIEW_ANALYTICS_CONSENT', 'true');
    vi.resetModules();
    try {
      window.localStorage.setItem(ANALYTICS_CONSENT_KEY, 'denied');
      const preview = await import('../consent');
      expect(preview.CONSENT_PREVIEW).toBe(true);
      preview.setAnalyticsConsent('granted');
      expect(preview.getAnalyticsConsent()).toBe('granted');
      expect(preview.hasAnalyticsConsent()).toBe(false);
      expect(getAnalyticsConsent()).toBe('denied');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('is not given until the visitor answers', () => {
    expect(getAnalyticsConsent()).toBe('unset');
    expect(hasAnalyticsConsent()).toBe(false);
  });

  it('keeps only the answer on the device, with no identifier', () => {
    setAnalyticsConsent('granted');
    expect(hasAnalyticsConsent()).toBe(true);
    expect(window.localStorage.length).toBe(1);
    expect(window.localStorage.getItem(ANALYTICS_CONSENT_KEY)).toBe('granted');
    expect(document.cookie).toBe('');

    setAnalyticsConsent('denied');
    expect(hasAnalyticsConsent()).toBe(false);
    expect(window.localStorage.getItem(ANALYTICS_CONSENT_KEY)).toBe('denied');
  });

  it('reads a stored answer after a reload', async () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, 'granted');
    vi.resetModules();
    const fresh = await import('../consent');
    expect(fresh.getAnalyticsConsent()).toBe('granted');
  });

  it('ignores a stored value it does not know', () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, 'yes');
    expect(getAnalyticsConsent()).toBe('unset');
    expect(hasAnalyticsConsent()).toBe(false);
  });

  it('holds the answer for the page load when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(getAnalyticsConsent()).toBe('unset');
    expect(() => setAnalyticsConsent('denied')).not.toThrow();
    expect(getAnalyticsConsent()).toBe('denied');
  });

  it('clearing asks again and stops recording', () => {
    setAnalyticsConsent('granted');
    clearAnalyticsConsent();
    expect(getAnalyticsConsent()).toBe('unset');
    expect(window.localStorage.getItem(ANALYTICS_CONSENT_KEY)).toBeNull();
  });

  it('follows an answer given in another tab', () => {
    setAnalyticsConsent('granted');
    const listener = vi.fn();
    const unsubscribe = subscribeAnalyticsConsent(listener);
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, 'denied');
    window.dispatchEvent(new StorageEvent('storage', { key: ANALYTICS_CONSENT_KEY }));
    expect(listener).toHaveBeenCalled();
    expect(getAnalyticsConsent()).toBe('denied');
    unsubscribe();
  });

  it('the hook re-renders on every answer', () => {
    const { result } = renderHook(() => useAnalyticsConsent());
    expect(result.current[0]).toBe('unset');
    act(() => result.current[1]('granted'));
    expect(result.current[0]).toBe('granted');
    act(() => result.current[1]('denied'));
    expect(result.current[0]).toBe('denied');
  });
});
