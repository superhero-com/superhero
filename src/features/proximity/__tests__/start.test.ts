import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { CONFIG } from '@/config';
import { formatAddress } from '@/utils/address';

import * as device from '../device';
import { BERLIN, FRIENDS, NOW } from '../protocol/__tests__/fixtures';
import { ACTIVE_TICK_MS, type RunnerDeps, type TickReason } from '../runner';
import { friendRevocations } from '../revocations';
import type { NearbyDeps } from '../service';
import { HIDDEN_TICK_MS, RETURN_AFTER_MS, startNearby } from '../start';

const mocks = vi.hoisted(() => ({
  deps: null as unknown,
  runner: null as unknown,
  tick: (() => Promise.resolve()) as (reason: string) => Promise<void>,
  /** When any tab of the account last read the inbox, in seconds. */
  syncedAt: null as number | null,
}));

vi.mock('../session', () => ({
  createNearbyService: (deps: unknown) => {
    mocks.deps = deps;
    return {
      disconnect: vi.fn(),
      close: vi.fn(),
      snapshot: async () => ({ syncedAt: mocks.syncedAt }),
    };
  },
}));
vi.mock('../runner', async (original) => ({
  ...(await original<object>()),
  NearbyRunner: class {
    ticks: TickReason[] = [];

    busy = false;

    healthy = true;

    cutOff = false;

    clearFix = vi.fn();

    stop = vi.fn();

    constructor(readonly deps: RunnerDeps) {
      mocks.runner = this;
    }

    tick(reason: TickReason) {
      this.ticks.push(reason);
      return mocks.tick(reason);
    }
  },
}));
vi.mock('../device', () => ({
  currentFix: vi.fn(),
  getLocationPrecision: vi.fn(),
  showNearbyNotice: vi.fn(async () => undefined),
}));

interface FakeRunner {
  deps: RunnerDeps;
  ticks: TickReason[];
  busy: boolean;
  healthy: boolean;
  cutOff: boolean;
  clearFix: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

let hidden = false;
/** Stopped after each test, so a failed one leaves no timers or listeners running. */
let started: (() => void)[] = [];

function setHidden(next: boolean) {
  hidden = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

function start({ current = (): boolean => true } = {}) {
  const onSnapshot = vi.fn();
  const running = startNearby({
    address: FRIENDS[0],
    pubkey: 'a'.repeat(64),
    isCurrent: current,
    onSnapshot,
  });
  started.push(running.stop);
  return {
    ...running,
    onSnapshot,
    fake: mocks.runner as FakeRunner,
    deps: mocks.deps as Pick<NearbyDeps, 'notify'>,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.tick = () => Promise.resolve();
  mocks.syncedAt = null;
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
});

afterEach(() => {
  started.forEach((stop) => stop());
  started = [];
  Reflect.deleteProperty(document, 'hidden');
  localStorage.clear();
});

describe('startNearby', () => {
  it('runs a round at once, then on a timer while the page is visible', async () => {
    const { fake } = start();
    expect(fake.ticks).toEqual(['foreground']);

    await vi.advanceTimersByTimeAsync(ACTIVE_TICK_MS);
    expect(fake.ticks).toEqual(['foreground', 'timer']);

    setHidden(true);
    await vi.advanceTimersByTimeAsync(3 * ACTIVE_TICK_MS);
    expect(fake.ticks.filter((reason) => reason === 'timer')).toHaveLength(1);
  });

  it('hangs up while hidden, and runs a round on the return', async () => {
    hidden = true;
    const { fake, service } = start();
    expect(fake.ticks).toEqual([]);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground']);
    setHidden(true);
    expect(service.disconnect).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(RETURN_AFTER_MS);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'foreground']);
  });

  it('runs no round on a return within a minute of the last', async () => {
    const { fake } = start();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(RETURN_AFTER_MS - 1000);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground']);

    setHidden(true);
    await vi.advanceTimersByTimeAsync(1000);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'foreground']);
  });

  it('forgets where we were once back after longer than a visible page goes unchecked', async () => {
    const { fake } = start();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(ACTIVE_TICK_MS);
    setHidden(false);
    expect(fake.clearFix).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);

    setHidden(true);
    await vi.advanceTimersByTimeAsync(ACTIVE_TICK_MS + 1);
    setHidden(false);
    expect(fake.clearFix).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'foreground', 'foreground']);
  });

  it('looks again at once on a return when leaving cut the last look short', async () => {
    const { fake } = start();
    fake.cutOff = true;
    setHidden(true);
    await vi.advanceTimersByTimeAsync(1000);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'foreground']);
  });

  it('while hidden, only reads the inbox every 15 minutes, and hangs up after each', async () => {
    const { fake, service } = start();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(HIDDEN_TICK_MS);
    expect(fake.ticks).toEqual(['foreground', 'background']);
    expect(service.disconnect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(HIDDEN_TICK_MS);
    expect(fake.ticks).toEqual(['foreground', 'background', 'background']);
    expect(service.disconnect).toHaveBeenCalledTimes(3);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(HIDDEN_TICK_MS);
    expect(fake.ticks.filter((reason) => reason === 'background')).toHaveLength(2);
  });

  it('leaves a hidden round to another tab that read the inbox lately', async () => {
    const { fake, service } = start();
    setHidden(true);
    const startedAt = Date.now();
    const syncedBefore = (round: number, minutes: number) => Math.floor(
      (startedAt + round * HIDDEN_TICK_MS - minutes * 60_000) / 1000,
    );
    mocks.syncedAt = syncedBefore(1, 1);
    await vi.advanceTimersByTimeAsync(HIDDEN_TICK_MS);
    expect(fake.ticks).toEqual(['foreground']);
    expect(service.disconnect).toHaveBeenCalledOnce();

    mocks.syncedAt = syncedBefore(2, 8);
    await vi.advanceTimersByTimeAsync(HIDDEN_TICK_MS);
    expect(fake.ticks).toEqual(['foreground', 'background']);
  });

  it('runs its own round on a return during a hidden one, once that ends', async () => {
    let finish = () => {};
    mocks.tick = (reason) => (reason === 'background'
      ? new Promise((resolve) => {
        finish = resolve;
      })
      : Promise.resolve());
    const { fake, service } = start();
    setHidden(true);
    await vi.advanceTimersByTimeAsync(HIDDEN_TICK_MS);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'background']);

    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'background', 'foreground']);
    // The page is back: the round's socket stays up.
    expect(service.disconnect).toHaveBeenCalledOnce();
  });

  it('takes a fix only while the page is visible and still runs for this account', () => {
    let current = true;
    const { fake } = start({ current: () => current });
    expect(fake.deps.canTakeFix?.()).toBe(true);
    hidden = true;
    expect(fake.deps.canTakeFix?.()).toBe(false);
    hidden = false;
    current = false;
    expect(fake.deps.canTakeFix?.()).toBe(false);
  });

  it('passes on snapshots only while it runs for this account', () => {
    let current = true;
    const { fake, onSnapshot } = start({ current: () => current });
    const snapshot = {} as Parameters<RunnerDeps['onSnapshot']>[0];
    const own = { area: BERLIN, at: NOW };
    fake.deps.onSnapshot(snapshot, false, own, true);
    current = false;
    fake.deps.onSnapshot(snapshot, true, null, false);
    expect(onSnapshot.mock.calls).toEqual([[snapshot, false, own, true]]);
  });

  it('names a friend without a chain name by a short address', async () => {
    const { deps } = start();
    const notice = { level: 'city' } as Parameters<NearbyDeps['notify']>[0];
    const friend = { address: FRIENDS[1], name: null };
    await deps.notify(notice, friend as Parameters<NearbyDeps['notify']>[1]);
    await deps.notify(notice, { ...friend, name: 'bob.chain' } as Parameters<NearbyDeps['notify']>[1]);
    // The API gives an account without a name its address as the name.
    await deps.notify(notice, { ...friend, name: FRIENDS[1] } as Parameters<NearbyDeps['notify']>[1]);
    const short = formatAddress(FRIENDS[1], 6);
    expect(vi.mocked(device.showNearbyNotice).mock.calls.map(([level, name]) => [level, name]))
      .toEqual([['city', short], ['city', 'bob.chain'], ['city', short]]);
  });

  it('shows no notice once its account stopped, or once the friend is blocked', async () => {
    let current = true;
    const { deps } = start({ current: () => current });
    const notice = { level: 'city' } as Parameters<NearbyDeps['notify']>[0];
    const shownFor = async (address: string) => {
      await deps.notify(notice, { address, name: null } as Parameters<NearbyDeps['notify']>[1]);
      return vi.mocked(device.showNearbyNotice).mock.calls.at(-1)![2]!;
    };
    const bob = await shownFor(FRIENDS[1]);
    const carol = await shownFor(FRIENDS[2]);
    expect([bob(), carol()]).toEqual([true, true]);

    // While the notice waits for its worker.
    await friendRevocations(CONFIG.NETWORK, FRIENDS[0]).confirm('block', FRIENDS[1]);
    expect([bob(), carol()]).toEqual([false, true]);
    current = false;
    expect(carol()).toBe(false);
  });

  it('runs a round once the network is back, while the page is visible', async () => {
    const { fake, stop } = start();
    window.dispatchEvent(new Event('online'));
    expect(fake.ticks).toEqual(['foreground', 'timer']);

    hidden = true;
    window.dispatchEvent(new Event('online'));
    hidden = false;
    stop();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'timer']);
  });

  it('runs one more round when the one it joined failed for want of the network', async () => {
    const { fake } = start();
    fake.busy = true;
    fake.healthy = false;
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'timer', 'timer']);

    // A round of its own that fails says the relay is down, not the network.
    fake.busy = false;
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.ticks).toEqual(['foreground', 'timer', 'timer', 'timer']);
  });

  it('stops for good: no more rounds, and the service closes', async () => {
    const { fake, service, stop } = start();
    stop();
    expect(fake.stop).toHaveBeenCalledOnce();
    expect(service.close).toHaveBeenCalledOnce();

    setHidden(true);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(2 * ACTIVE_TICK_MS);
    expect(fake.ticks).toEqual(['foreground']);
    expect(service.disconnect).not.toHaveBeenCalled();
  });
});
