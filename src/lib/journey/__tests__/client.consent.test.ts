import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

// The app client builds the real tracker. Capture what it is built with.
const created: Array<{ options: any; tracker: any }> = [];
vi.mock('../tracker', () => ({
  JOURNEY_PATH: '/api/analytics/journey/events',
  createJourneyTracker: vi.fn((options: any) => {
    const tracker = {
      track: vi.fn(),
      setPage: vi.fn(),
      flush: vi.fn(),
      discard: vi.fn(),
      isEnabled: vi.fn(() => true),
      pending: () => [],
    };
    created.push({ options, tracker });
    return tracker;
  }),
}));

describe('journey client consent wiring', () => {
  beforeEach(() => {
    created.length = 0;
    vi.resetModules();
    window.localStorage.clear();
  });

  it('builds the tracker behind the visitor opt-in', async () => {
    const client = await import('../client');
    const consent = await import('../consent');
    client.track('page_view');
    expect(created).toHaveLength(1);
    const { hasConsent } = created[0].options;
    expect(typeof hasConsent).toBe('function');
    expect(hasConsent()).toBe(false);
    consent.setAnalyticsConsent('granted');
    expect(hasConsent()).toBe(true);
    consent.setAnalyticsConsent('denied');
    expect(hasConsent()).toBe(false);
  });

  it('drops the queue as soon as the visitor says no', async () => {
    const client = await import('../client');
    const consent = await import('../consent');
    consent.setAnalyticsConsent('granted');
    client.track('page_view');
    const { tracker } = created[0];
    expect(tracker.discard).not.toHaveBeenCalled();
    consent.setAnalyticsConsent('denied');
    expect(tracker.discard).toHaveBeenCalledTimes(1);
  });

  it('asks only where the tracker could record at all', async () => {
    const client = await import('../client');
    expect(client.canAskForAnalyticsConsent()).toBe(true);
    created[0].tracker.isEnabled.mockReturnValue(false);
    expect(client.canAskForAnalyticsConsent()).toBe(false);
  });
});
