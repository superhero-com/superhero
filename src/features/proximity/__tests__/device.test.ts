import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

type Device = typeof import('../device');

const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

/**
 * The browser: one answer per `getCurrentPosition`, a site permission, notifications.
 * 'denied' refuses the prompt, which blocks the site; 'dismissed' closes it unanswered;
 * 'later' leaves the answer to `answer()`.
 */
function browser({
  permission = 'prompt' as PermissionState | 'throws',
  fixes = [] as ('fix' | 'denied' | 'dismissed' | 'timeout' | 'hang' | 'later')[],
  notifications = 'granted' as NotificationPermission | 'none',
  registration = null as { scriptURL: string } | null,
} = {}) {
  let state = permission;
  let answer: (fix: 'fix' | 'denied') => void = () => {};
  const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>((success, failure) => {
    const give = (fix: 'fix' | 'denied' | 'dismissed' | 'timeout') => {
      if (fix === 'fix') {
        const coords = { latitude: 52.52, longitude: 13.41, accuracy: 30 };
        success({ coords } as GeolocationPosition);
        return;
      }
      if (fix === 'denied' && state !== 'throws') state = 'denied';
      failure?.({
        code: fix === 'timeout' ? TIMEOUT : PERMISSION_DENIED,
        PERMISSION_DENIED,
      } as GeolocationPositionError);
    };
    const next = fixes.shift() ?? 'hang';
    if (next === 'later') answer = give;
    else if (next !== 'hang') give(next);
  });
  const showNotification = vi.fn(async () => undefined);
  const existing = registration && { active: registration, showNotification };
  const installing = Object.assign(new EventTarget(), { state: 'installing' });
  const registered = { active: null, installing, showNotification };
  const register = vi.fn(async () => registered);
  const activate = () => {
    installing.state = 'activated';
    installing.dispatchEvent(new Event('statechange'));
  };
  vi.stubGlobal('navigator', {
    geolocation: { getCurrentPosition },
    permissions: {
      query: async () => {
        if (state === 'throws') throw new TypeError('unsupported');
        return { state };
      },
    },
    serviceWorker: { getRegistration: async () => existing ?? undefined, register },
  });
  if (notifications !== 'none') {
    vi.stubGlobal('Notification', {
      permission: notifications,
      requestPermission: vi.fn(async () => notifications),
    });
  }
  return {
    getCurrentPosition,
    register,
    showNotification,
    activate,
    answer: (fix: 'fix' | 'denied') => answer(fix),
  };
}

// Each test is a fresh page: whether it got a fix is the module's own state.
const load = async (): Promise<Device> => {
  vi.resetModules();
  return import('../device');
};

beforeEach(() => {
  vi.stubGlobal('Notification', undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('location', () => {
  it('passes on what the site permission says', async () => {
    browser({ permission: 'granted' });
    const device = await load();
    expect(await device.getLocationAccess()).toBe('granted');
    expect(await device.getLocationPrecision()).toBe('neighborhood');

    browser({ permission: 'denied' });
    expect(await device.getLocationAccess()).toBe('denied');
    expect(await device.getLocationPrecision()).toBe('denied');
  });

  it('counts a one-time grant only while the page that got it is open', async () => {
    browser({ permission: 'prompt', fixes: ['fix'] });
    let device = await load();
    expect(await device.getLocationAccess()).toBe('undetermined');
    expect(await device.getLocationPrecision()).toBe('unavailable');

    expect(await device.requestLocationAccess()).toBe('granted');
    expect(await device.getLocationPrecision()).toBe('neighborhood');

    browser({ permission: 'prompt' });
    device = await load();
    expect(await device.getLocationAccess()).toBe('undetermined');
  });

  it('falls back to its own fixes without the Permissions API', async () => {
    browser({ permission: 'throws', fixes: ['fix'] });
    const device = await load();
    expect(await device.getLocationAccess()).toBe('undetermined');
    expect(await device.requestLocationAccess()).toBe('granted');
  });

  it('reports a refused prompt, and a browser without geolocation', async () => {
    browser({ fixes: ['denied'] });
    const device = await load();
    expect(await device.requestLocationAccess()).toBe('denied');
    browser({ permission: 'throws', fixes: ['denied'] });
    expect(await device.requestLocationAccess()).toBe('denied');

    vi.stubGlobal('navigator', {});
    expect(await device.getLocationAccess()).toBe('unsupported');
    expect(await device.currentFix('city')).toBeNull();
  });

  it('reads a prompt closed without an answer as one still to ask, not a block', async () => {
    browser({ fixes: ['dismissed'] });
    const device = await load();
    expect(await device.requestLocationAccess()).toBe('undetermined');
  });

  it('waits on a tap for as long as the prompt stays open', async () => {
    vi.useFakeTimers();
    const { answer } = browser({ fixes: ['later'] });
    const device = await load();
    let access: string | undefined;
    const asking = device.requestLocationAccess().then((result) => {
      access = result;
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(access).toBeUndefined();
    answer('fix');
    await asking;
    expect(access).toBe('granted');
  });

  it('never prompts for a fix of its own', async () => {
    const { getCurrentPosition } = browser({ permission: 'prompt' });
    const device = await load();
    expect(await device.currentFix('neighborhood')).toBeNull();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it('asks for the precision the level needs, and none for off', async () => {
    const { getCurrentPosition } = browser({ permission: 'granted', fixes: ['fix', 'fix'] });
    const device = await load();
    expect(await device.currentFix('off')).toBeNull();
    expect(await device.currentFix('neighborhood')).toEqual({ lat: 52.52, lng: 13.41, accuracyM: 30 });
    expect(await device.currentFix('city')).not.toBeNull();
    expect(getCurrentPosition.mock.calls.map(([, , options]) => options?.enableHighAccuracy))
      .toEqual([true, false]);
  });

  it('gives no fix on an error, or after 20 seconds without an answer', async () => {
    browser({ permission: 'granted', fixes: ['timeout', 'hang'] });
    const device = await load();
    expect(await device.currentFix('city')).toBeNull();

    vi.useFakeTimers();
    const fix = device.currentFix('city');
    await vi.advanceTimersByTimeAsync(19_999);
    let settled = false;
    fix.finally(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await fix).toBeNull();
  });
});

describe('notifications', () => {
  it('reads the permission, and asks for it', async () => {
    browser({ notifications: 'default' });
    const device = await load();
    expect(device.getNotificationAccess()).toBe('undetermined');
    vi.mocked(Notification.requestPermission).mockImplementation(async () => {
      vi.stubGlobal('Notification', { permission: 'granted' });
      return 'granted';
    });
    expect(await device.requestNotificationAccess()).toBe('granted');

    browser({ notifications: 'denied' });
    expect(device.getNotificationAccess()).toBe('denied');
  });

  it('is unsupported without the Notification API or service workers', async () => {
    browser({ notifications: 'none' });
    const device = await load();
    expect(device.getNotificationAccess()).toBe('unsupported');
    expect(await device.requestNotificationAccess()).toBe('unsupported');

    vi.stubGlobal('navigator', {});
    vi.stubGlobal('Notification', { permission: 'granted' });
    expect(device.getNotificationAccess()).toBe('unsupported');
  });

  it('shows a match through the push worker, opening the Friends nearby page', async () => {
    const { register, showNotification } = browser({
      registration: { scriptURL: 'https://app.test/notifications-sw.js' },
    });
    const device = await load();
    await device.showNearbyNotice('city', 'Bob');
    expect(register).not.toHaveBeenCalled();
    expect(showNotification).toHaveBeenCalledWith('Friend nearby', expect.objectContaining({
      body: 'Bob is in your city',
      data: { url: '/chat/nearby' },
    }));
  });

  it('registers the push worker when there is none, and waits until it runs', async () => {
    const { register, showNotification, activate } = browser();
    const device = await load();
    const shown = device.showNearbyNotice('neighborhood', 'Bob');
    await vi.waitFor(() => expect(register).toHaveBeenCalledWith('/notifications-sw.js', { scope: '/' }));
    await new Promise((resolve) => {
      setTimeout(resolve);
    });
    expect(showNotification).not.toHaveBeenCalled();

    activate();
    await shown;
    expect(showNotification).toHaveBeenCalledOnce();
  });

  it('shows nothing without permission, or once the account it was for is gone', async () => {
    browser({ notifications: 'denied' });
    let device = await load();
    await expect(device.showNearbyNotice('city', 'Bob')).rejects.toThrow('Notifications disabled');

    const { showNotification } = browser({
      registration: { scriptURL: 'https://app.test/notifications-sw.js' },
    });
    device = await load();
    await expect(device.showNearbyNotice('city', 'Bob', () => false)).rejects.toThrow();
    expect(showNotification).not.toHaveBeenCalled();
  });
});
