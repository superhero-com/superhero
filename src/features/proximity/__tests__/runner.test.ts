// @vitest-environment node
import {
  describe, expect, it, vi,
} from 'vitest';

import type { Fix } from '../area';
import { INITIAL_STATE } from '../engine';
import {
  type Area, cutArea, type Level, type SettingsPayload,
} from '../protocol';
import { BERLIN, NOW } from '../protocol/__tests__/fixtures';
import {
  ACTIVE_TICK_MS,
  FIX_EVERY_MS,
  IDLE_RETRY_MS,
  IDLE_SYNC_MS,
  NearbyRunner,
  type TickReason,
} from '../runner';
import type { NearbySnapshot, SyncOptions } from '../service';

const placing = vi.hoisted(() => ({ fails: false }));
vi.mock('../area', async (original) => {
  const actual = await original<typeof import('../area')>();
  return {
    ...actual,
    areaFromFix: async (...args: Parameters<typeof actual.areaFromFix>) => {
      if (placing.fails) throw new Error('Failed to fetch dynamically imported module');
      return actual.areaFromFix(...args);
    },
  };
});

const [lat, lng] = [52.5219, 13.4132];
const SETTINGS: SettingsPayload = {
  v: 1,
  seq: NOW * 1000,
  enabled: true,
  default_level: 'neighborhood',
  levels: {},
};

/** `stored: false` is a device that never had settings: none saved, or its screen never opened. */
function setup({ enabled = true, syncedAt = NOW as number | null, stored = true } = {}) {
  const clock = { now: NOW * 1000 };
  const settings = enabled ? SETTINGS : { ...SETTINGS, enabled: false };
  const snap: NearbySnapshot = {
    state: { ...INITIAL_STATE, settings: stored ? settings : null },
    friends: {},
    syncedAt,
    pending: 0,
  };
  const calls: string[] = [];
  const syncOptions: (SyncOptions | undefined)[] = [];
  const reported: Area[] = [];
  /** The relay verdict each tick ended with. */
  const health: boolean[] = [];
  let lastHealthy = true;
  /** Every report, the one before the first sync included. */
  const reports: { area: Area | null; checked: boolean }[] = [];
  const fixLevels: Level[] = [];
  const errors: unknown[] = [];
  const fake = {
    fix: { lat, lng, accuracyM: 50 } as Fix | null,
    failSync: false,
    /** The inbox was read, but a settings change still can't get out. */
    failOutbox: false,
    failFix: false,
    /** Settings another device saved, delivered by the next sync. */
    incoming: null as SettingsPayload | null,
    syncGate: null as Promise<void> | null,
    /** Whether the page may take a fix now: visible, and still this account's. */
    canTakeFix: true,
    /** Runs while the fix is taken. */
    duringFix: () => {},
  };
  const runner = new NearbyRunner({
    now: () => clock.now,
    service: {
      snapshot: async () => JSON.parse(JSON.stringify(snap)) as NearbySnapshot,
      sync: async (options) => {
        calls.push('sync');
        syncOptions.push(options);
        await fake.syncGate;
        if (fake.failSync) throw new Error('relay down');
        snap.syncedAt = Math.floor(clock.now / 1000);
        snap.pending = 0;
        if (fake.incoming) snap.state = { ...snap.state, settings: fake.incoming };
        if (fake.failOutbox) throw new Error('relay refused the outbox');
        return { notices: [], fetched: 0, rejected: {} };
      },
      reportArea: async (area) => {
        calls.push('report');
        reported.push(area);
        return [];
      },
    },
    currentFix: async (level) => {
      calls.push('fix');
      fixLevels.push(level);
      fake.duringFix();
      if (fake.failFix) throw new Error('location services off');
      return fake.fix;
    },
    canTakeFix: () => fake.canTakeFix,
    onSnapshot: (_next, healthy, own, checked) => {
      lastHealthy = healthy;
      reports.push({ area: own?.area ?? null, checked });
    },
    onError: (error) => errors.push(error),
  });
  const tick = async (reason: TickReason) => {
    await runner.tick(reason);
    health.push(lastHealthy);
  };
  return {
    clock,
    snap,
    calls,
    syncOptions,
    reported,
    health,
    reports,
    fixLevels,
    errors,
    fake,
    runner,
    tick,
  };
}

describe('NearbyRunner', () => {
  it('syncs, then reports the area of a fresh fix', async () => {
    const {
      calls, reported, fixLevels, tick,
    } = setup();
    await tick('foreground');
    expect(calls).toEqual(['sync', 'fix', 'report']);
    expect(reported).toEqual([BERLIN]);
    expect(fixLevels).toEqual(['neighborhood']);
  });

  it('takes a fix on each timer tick, even one that fires early, unless one was just taken', async () => {
    const { clock, calls, tick } = setup();
    await tick('foreground');
    calls.length = 0;
    clock.now += 60_000;
    await tick('timer');
    expect(calls).toEqual(['sync']);
    clock.now += ACTIVE_TICK_MS - 1000;
    await tick('timer');
    expect(calls).toEqual(['sync', 'sync', 'fix', 'report']);
    expect(FIX_EVERY_MS).toBeLessThan(ACTIVE_TICK_MS);
  });

  it('reports the area no finer than we share it with anyone', async () => {
    const { snap, reported, tick } = setup();
    snap.state.settings = { ...SETTINGS, default_level: 'city' };
    // A friend's finer card needs nothing finer: we match it at the level we share.
    snap.state.cards = {
      ['f'.repeat(64)]: {
        v: 1, seq: 1, valid_until: NOW + 3600, ...BERLIN,
      },
    };
    await tick('foreground');
    // A move to another neighborhood would start rounds that send nobody anything.
    expect(reported).toEqual([cutArea(BERLIN, 'city')]);

    const closer = setup();
    closer.snap.state.settings = {
      ...SETTINGS,
      default_level: 'city',
      levels: { ak_1: 'neighborhood' },
    };
    await closer.tick('foreground');
    expect(closer.reported).toEqual([BERLIN]);
  });

  it('takes a fix on every return to the app', async () => {
    const { clock, calls, tick } = setup();
    await tick('foreground');
    clock.now += 1000;
    await tick('foreground');
    expect(calls.filter((call) => call === 'fix')).toHaveLength(2);
  });

  it('in the background, reads the inbox but never takes a fix', async () => {
    const { clock, calls, tick } = setup();
    await tick('background');
    clock.now += FIX_EVERY_MS;
    await tick('background');
    expect(calls).toEqual(['sync', 'sync']);

    const off = setup({ enabled: false });
    off.snap.pending = 1;
    await off.tick('background');
    expect(off.calls).toEqual(['sync']);
  });

  it('while off, only checks for settings from another device every few hours', async () => {
    const { clock, calls, tick } = setup({ enabled: false });
    await tick('foreground');
    await tick('timer');
    expect(calls).toEqual([]);
    clock.now += IDLE_SYNC_MS;
    await tick('timer');
    expect(calls).toEqual(['sync']);
  });

  it('never syncs on its own before this device holds settings, only when asked', async () => {
    const { clock, calls, tick } = setup({ enabled: false, syncedAt: null, stored: false });
    await tick('foreground');
    await tick('timer');
    await tick('background');
    clock.now += IDLE_SYNC_MS;
    await tick('timer');
    expect(calls).toEqual([]);
    // The screen opening asks.
    await tick('manual');
    expect(calls).toEqual(['sync']);

    const stored = setup({ enabled: false, syncedAt: null });
    await stored.tick('timer');
    expect(stored.calls).toEqual(['sync']);
  });

  it('while off, still sends a change the relay has not taken yet', async () => {
    const { snap, calls, tick } = setup({ enabled: false });
    snap.pending = 2;
    await tick('timer');
    expect(calls).toEqual(['sync']);
    await tick('timer');
    expect(calls).toEqual(['sync']);
  });

  it('syncs at once when it never has, or when asked', async () => {
    const never = setup({ enabled: false, syncedAt: null });
    await never.tick('timer');
    expect(never.calls).toEqual(['sync']);

    const asked = setup({ enabled: false });
    await asked.tick('manual');
    expect(asked.calls).toEqual(['sync']);
  });

  it('tells the service which syncs someone asked for', async () => {
    const { syncOptions, tick } = setup();
    await tick('timer');
    await tick('manual');
    await tick('background');
    expect(syncOptions).toEqual([{ manual: false }, { manual: true }, { manual: false }]);
  });

  it('while off, waits a while after a failed check before the next', async () => {
    const {
      clock, calls, fake, tick,
    } = setup({ enabled: false, syncedAt: null });
    fake.failSync = true;
    await tick('timer');
    await tick('foreground');
    expect(calls).toEqual(['sync']);
    // Someone asking still syncs at once.
    await tick('manual');
    expect(calls).toEqual(['sync', 'sync']);
    clock.now += IDLE_RETRY_MS;
    await tick('timer');
    expect(calls).toEqual(['sync', 'sync', 'sync']);
    fake.failSync = false;
    clock.now += IDLE_RETRY_MS;
    await tick('timer');
    await tick('timer');
    expect(calls).toHaveLength(4);
  });

  it('keeps the last relay verdict through a tick that left the relay alone', async () => {
    const { fake, health, tick } = setup({ enabled: false, syncedAt: null });
    fake.failSync = true;
    await tick('timer');
    await tick('timer');
    expect(health).toEqual([false, false]);
  });

  it('starts sharing in the same tick that brings settings from another device', async () => {
    const { calls, fake, tick } = setup({ enabled: false, syncedAt: null });
    fake.incoming = SETTINGS;
    await tick('timer');
    expect(calls).toEqual(['sync', 'fix', 'report']);
  });

  it('reports nothing without a usable fix, and blames neither on the relay', async () => {
    const atSea = setup();
    atSea.fake.fix = { lat: 30, lng: -30, accuracyM: 10 };
    await atSea.tick('foreground');
    expect(atSea.reported).toEqual([]);

    const noLocation = setup();
    noLocation.fake.failFix = true;
    await noLocation.tick('foreground');
    expect(noLocation.reported).toEqual([]);
    expect([...atSea.health, ...noLocation.health]).toEqual([true, true]);
  });

  it('takes no fix when the page may not, and reports none it may no longer', async () => {
    const hidden = setup();
    hidden.fake.canTakeFix = false;
    await hidden.tick('foreground');
    expect(hidden.calls).toEqual(['sync']);

    const leaving = setup();
    leaving.fake.duringFix = () => {
      leaving.fake.canTakeFix = false;
    };
    await leaving.tick('foreground');
    expect(leaving.calls).toEqual(['sync', 'fix']);
    expect(leaving.reported).toEqual([]);
  });

  it('blames no failure to place a fix on the relay', async () => {
    const { health, reported, tick } = setup();
    placing.fails = true;
    try {
      await tick('foreground');
    } finally {
      placing.fails = false;
    }
    expect(reported).toEqual([]);
    expect(health).toEqual([true]);
  });

  it('reports a failed sync, then recovers on the next tick', async () => {
    const {
      clock, fake, health, tick,
    } = setup();
    fake.failSync = true;
    await expect(tick('foreground')).resolves.toBeUndefined();
    fake.failSync = false;
    clock.now += 60_000;
    await tick('timer');
    expect(health).toEqual([false, true]);
  });

  it('shares nothing in a tick whose sync failed, as another device may have switched off', async () => {
    const unread = setup();
    unread.fake.failSync = true;
    await unread.tick('foreground');
    expect(unread.calls).toEqual(['sync']);

    const stuck = setup();
    stuck.fake.failOutbox = true;
    await stuck.tick('foreground');
    expect(stuck.calls).toEqual(['sync']);

    // The next tick that reads the inbox takes the fix it skipped.
    stuck.fake.failOutbox = false;
    stuck.clock.now += 60_000;
    await stuck.tick('timer');
    expect(stuck.calls).toEqual(['sync', 'sync', 'fix', 'report']);
  });

  it('shows the stored state before the first sync, without an area to match against', async () => {
    const { fake, reports, tick } = setup();
    let release = () => undefined as void;
    fake.syncGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = tick('foreground');
    await vi.waitFor(() => expect(reports).toEqual([{ area: null, checked: false }]));
    release();
    await first;
    expect(reports).toEqual([{ area: null, checked: false }, { area: BERLIN, checked: true }]);
  });

  it('tells done looking without an area from still looking', async () => {
    const noFix = setup();
    noFix.fake.failFix = true;
    await noFix.tick('foreground');
    const relayDown = setup();
    relayDown.fake.failSync = true;
    await relayDown.tick('foreground');
    const off = setup({ enabled: false });
    await off.tick('foreground');
    expect([noFix, relayDown, off].map(({ reports }) => reports.at(-1))).toEqual([
      { area: null, checked: true },
      { area: null, checked: true },
      { area: null, checked: false },
    ]);
  });

  it('keeps the area through a hidden tick, and forgets it when told to', async () => {
    const { reports, runner, tick } = setup();
    await tick('foreground');
    await tick('background');
    expect(reports.at(-1)).toEqual({ area: BERLIN, checked: true });

    runner.clearFix();
    await tick('foreground');
    expect(reports.slice(-2)).toEqual([
      { area: null, checked: false },
      { area: BERLIN, checked: true },
    ]);
  });

  it('says when the page was hidden before it could find the area', async () => {
    const {
      fake, reports, runner, tick,
    } = setup();
    fake.duringFix = () => {
      fake.canTakeFix = false;
    };
    await tick('foreground');
    expect(runner.cutOff).toBe(true);
    expect(reports.at(-1)).toEqual({ area: null, checked: false });

    fake.canTakeFix = true;
    fake.duringFix = () => {};
    await tick('foreground');
    expect(runner.cutOff).toBe(false);
    expect(reports.at(-1)).toEqual({ area: BERLIN, checked: true });
  });

  it('takes no area from a tick older than `clearFix`, and looks again after it', async () => {
    const {
      calls, fake, reports, runner, tick,
    } = setup();
    let release = () => undefined as void;
    fake.syncGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const old = tick('foreground');
    await vi.waitFor(() => expect(calls).toEqual(['sync']));
    runner.clearFix();
    const next = tick('foreground');
    fake.syncGate = null;
    release();
    await old;
    expect(calls).toEqual(['sync']);
    expect(reports.at(-1)).toEqual({ area: null, checked: false });
    await next;
    expect(calls).toEqual(['sync', 'sync', 'fix', 'report']);
    expect(reports.at(-1)).toEqual({ area: BERLIN, checked: true });
  });

  it('joins overlapping ticks, but runs a manual one again afterwards', async () => {
    const { calls, fake, tick } = setup();
    let release = () => undefined as void;
    fake.syncGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = tick('timer');
    const joined = tick('foreground');
    const manual = tick('manual');
    fake.syncGate = null;
    release();
    await Promise.all([first, joined, manual]);
    expect(calls.filter((call) => call === 'sync')).toHaveLength(2);
  });

  it('runs one manual tick after the running one, however many were asked for meanwhile', async () => {
    const {
      calls, fake, runner, tick,
    } = setup();
    let release = () => undefined as void;
    fake.syncGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = tick('timer');
    expect(runner.busy).toBe(true);
    const manual = [tick('manual'), tick('manual'), tick('manual')];
    fake.syncGate = null;
    release();
    await Promise.all([first, ...manual]);
    expect(calls.filter((call) => call === 'sync')).toHaveLength(2);
    expect(runner.busy).toBe(false);

    // One asked for while a manual tick runs still runs after it.
    fake.syncGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const again = tick('manual');
    const after = tick('manual');
    fake.syncGate = null;
    release();
    await Promise.all([again, after]);
    expect(calls.filter((call) => call === 'sync')).toHaveLength(4);
  });

  it('once stopped, ends the running tick quietly and starts no more', async () => {
    const {
      calls, errors, fake, reports, runner, tick,
    } = setup();
    let release = () => undefined as void;
    fake.syncGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.failSync = true;
    const running = tick('foreground');
    await Promise.resolve();
    expect(calls).toEqual(['sync']);
    runner.stop();
    release();
    await running;
    await tick('manual');
    expect(calls).toEqual(['sync']);
    expect(errors).toEqual([]);
    // Only the stored state, shown before the sync.
    expect(reports).toEqual([{ area: null, checked: false }]);
  });
});
