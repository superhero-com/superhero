import {
  afterEach, describe, expect, it, onTestFinished, vi,
} from 'vitest';
import type { PendingTransaction } from '../store';

const stores: (typeof import('../store'))[] = [];

async function openTab() {
  vi.resetModules();
  const store = await import('../store');
  stores.push(store);
  return store;
}

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// jsdom fires no storage event in the window that wrote, so fire the ones
// another tab's writes would have.
const storageChangedSince = (before: string[]) => {
  Object.keys(localStorage).filter((key) => !before.includes(key)).forEach((key) => {
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
};

const pending = (txHash: string, fields: Partial<PendingTransaction> = {}): PendingTransaction => ({
  kind: 'create_post',
  account: 'ak_wallet',
  txHash,
  startedAt: Date.now(),
  step: 'sent',
  meta: {},
  ...fields,
});

const show = (store: typeof import('../store')) => (
  store.listPendingTransactions().map(({ txHash }) => txHash).sort()
);

afterEach(() => {
  vi.restoreAllMocks();
  stores.splice(0).forEach((store) => store.clearPendingTransactions());
});

describe('pending transaction persistence', () => {
  it('preserves broadcasts and settlement updates from tabs with stale snapshots', async () => {
    const a = await openTab();
    const b = await openTab();
    expect(show(a)).toEqual([]);
    expect(show(b)).toEqual([]);

    let mine!: (mined: boolean) => void;
    a.trackPendingTransaction(pending('th_a'), {
      isMined: () => new Promise((resolve) => { mine = resolve; }),
    });
    b.trackPendingTransaction(pending('th_b'), { isMined: async () => false });
    expect(show(await openTab())).toEqual(['th_a', 'th_b']);

    mine(true);
    await flush();
    const observing = await openTab();
    expect(observing.findPendingTransaction({ match: ({ txHash }) => txHash === 'th_a' })?.step).toBe('confirmed');
    b.removePendingTransaction('th_b');
    expect(show(await openTab())).toEqual(['th_a']);
  });

  it('another tab sees a broadcast and its settlement as they happen', async () => {
    const b = await openTab();
    expect(show(b)).toEqual([]);
    const settled = vi.fn();
    b.onPendingTransactionSettled(settled);
    onTestFinished(b.synchronizePendingTransactions());

    const a = await openTab();
    let settle!: (result: Record<string, string>) => void;
    let before = Object.keys(localStorage);
    a.trackPendingTransaction(pending('th_live', { step: 'confirmed' }), {
      resolve: () => new Promise((resolve) => { settle = resolve; }),
    });
    storageChangedSince(before);
    expect(show(b)).toEqual(['th_live']);

    before = Object.keys(localStorage);
    settle({ id: 'post' });
    await flush();
    storageChangedSince(before);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'settled', result: { id: 'post' }, transaction: expect.objectContaining({ txHash: 'th_live' }),
    }));
    expect(show(b)).toEqual([]);
  });

  it('keeps a stale watcher from re-creating a settled record', async () => {
    const a = await openTab();
    let mine!: (mined: boolean) => void;
    a.trackPendingTransaction(pending('th_a'), {
      isMined: () => new Promise((resolve) => { mine = resolve; }),
    });
    const b = await openTab();
    b.removePendingTransaction('th_a');
    mine(true);
    await flush();

    expect(show(await openTab())).toEqual([]);
  });

  it('keeps settlement between a stale watcher’s read and write', async () => {
    const a = await openTab();
    const b = await openTab();
    let mine!: (mined: boolean) => void;
    const record = a.trackPendingTransaction(pending('th_race'), {
      isMined: () => new Promise((resolve) => { mine = resolve; }),
    });
    expect(show(b)).toEqual([record.txHash]);
    const { setItem } = Storage.prototype;
    let interleaved = false;
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function set(this: Storage, key, raw) {
      if (JSON.parse(raw).type === 'step') {
        write.mockRestore();
        b.removePendingTransaction(record.txHash);
        interleaved = true;
      }
      setItem.call(this, key, raw);
    });
    mine(true);
    await Promise.resolve();
    expect(interleaved).toBe(true);
    expect(show(await openTab())).toEqual([]);
  });

  it('leaves a newer record with the same hash when an older watcher settles', async () => {
    vi.useFakeTimers();
    const a = await openTab();
    let settle!: (result: Record<string, string>) => void;
    a.trackPendingTransaction(pending('th_same', { step: 'confirmed' }), {
      resolve: () => new Promise((resolve) => { settle = resolve; }),
    });
    const b = await openTab();
    vi.setSystemTime(Date.now() + 1);
    const replacement = b.trackPendingTransaction(pending('th_same', { step: 'confirmed', meta: { name: 'new' } }));
    settle({});
    await vi.advanceTimersByTimeAsync(0);
    expect((await openTab()).findPendingTransaction()).toEqual(replacement);
  });

  it('announces a result that arrives just after the time limit', async () => {
    vi.useFakeTimers();
    const store = await openTab();
    const settled = vi.fn();
    store.onPendingTransactionSettled(settled);
    let settle!: (result: Record<string, string>) => void;
    store.trackPendingTransaction(pending('th_late', { step: 'confirmed' }), {
      resolve: () => new Promise((resolve) => { settle = resolve; }),
    });
    vi.setSystemTime(Date.now() + store.PENDING_TRANSACTION_TIMEOUT_MS + 1);
    settle({ id: 'late' });
    await vi.advanceTimersByTimeAsync(0);

    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'settled', result: { id: 'late' } }));
    expect(show(store)).toEqual([]);
  });

  it('removing an expired transaction announces nothing', async () => {
    vi.useFakeTimers();
    const store = await openTab();
    const settled = vi.fn();
    store.onPendingTransactionSettled(settled);
    const record = store.trackPendingTransaction(pending('th_gone', { step: 'confirmed' }), {
      resolve: async () => undefined,
    });
    vi.setSystemTime(Date.now() + store.PENDING_TRANSACTION_TIMEOUT_MS + 1);
    store.removePendingTransaction(record.txHash);
    await vi.advanceTimersByTimeAsync(store.PENDING_TRANSACTION_POLL_MS);

    expect(settled).not.toHaveBeenCalled();
    expect(show(store)).toEqual([]);
  });

  it.each(['sent', 'confirmed'] as const)('retries a failed initial %s write on a later poll', async (step) => {
    vi.useFakeTimers();
    const store = await openTab();
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    store.trackPendingTransaction(pending('th_retry', { step }), {
      isMined: async () => true,
    });
    await vi.advanceTimersByTimeAsync(store.PENDING_TRANSACTION_POLL_MS);
    expect((await openTab()).findPendingTransaction()).toMatchObject({ txHash: 'th_retry', step: 'confirmed' });
    set.mockRestore();
  });

  it('honors settlement by an old client after initialization', async () => {
    const store = await openTab();
    const legacyKey = store.PENDING_TRANSACTIONS_STORAGE_KEY;
    localStorage.setItem(legacyKey, JSON.stringify([pending('th_legacy_settled', { kind: 'link_x' })]));
    expect(show(store)).toEqual(['th_legacy_settled']);
    localStorage.removeItem(legacyKey);
    expect(show(await openTab())).toEqual([]);
  });

  it('ignores a superseded X change rewritten by an old tab after the newer change settles', async () => {
    const store = await openTab();
    const legacyKey = store.PENDING_TRANSACTIONS_STORAGE_KEY;
    const older = pending('th_link', { kind: 'link_x', startedAt: Date.now() - 1_000 });
    const newer = pending('th_unlink', { kind: 'unlink_x' });
    localStorage.setItem(legacyKey, JSON.stringify([older, newer]));
    expect(show(store)).toEqual(['th_unlink']);
    store.removePendingTransaction('th_unlink');
    localStorage.setItem(legacyKey, JSON.stringify([older]));
    expect(show(await openTab())).toEqual([]);
  });

  it('cancels an initial write that failed before the transaction settled', async () => {
    vi.useFakeTimers();
    const store = await openTab();
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    store.trackPendingTransaction(pending('th_settled', { step: 'confirmed' }), { resolve: async () => ({}) });
    await vi.advanceTimersByTimeAsync(0);
    expect(show(store)).toEqual([]);
    write.mockRestore();
    await vi.advanceTimersByTimeAsync(store.PENDING_TRANSACTION_POLL_MS);
    expect(show(await openTab())).toEqual([]);
  });

  it('retries a failed removal after the transaction stops being watched', async () => {
    vi.useFakeTimers();
    const store = await openTab();
    const record = store.trackPendingTransaction(pending('th_retire', { step: 'confirmed' }));
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    store.removePendingTransaction(record.txHash);
    expect(show(store)).toEqual([]);
    write.mockRestore();
    await vi.advanceTimersByTimeAsync(store.PENDING_TRANSACTION_POLL_MS);
    expect(show(await openTab())).toEqual([]);
  });

  it.each(['broadcast', 'no hash'])('retires an X change from an already-open tab (%s)', async (mode) => {
    const b = await openTab();
    const x = await import('@/utils/confirmedXLink');
    expect(show(b)).toEqual([]);
    const a = await openTab();
    a.trackPendingTransaction(pending('th_link', { kind: 'link_x', step: 'confirmed' }), {
      resolve: async () => undefined,
    });
    a.trackPendingTransaction(pending('th_other', { kind: 'link_x', account: 'ak_other', step: 'confirmed' }), {
      resolve: async () => undefined,
    });
    if (mode === 'broadcast') {
      x.trackXLinkChange('ak_wallet', { kind: 'unlink', txHash: 'th_unlink' }, {
        isMined: async () => true,
        readLinkedUsername: async () => null,
      });
      await flush();
    } else x.rememberConfirmedXLink('ak_wallet', null);

    expect(show(await openTab())).toEqual(['th_other']);
  });

  it('retires a legacy entry when storage can only shrink', async () => {
    const store = await openTab();
    const legacyKey = store.PENDING_TRANSACTIONS_STORAGE_KEY;
    localStorage.setItem(legacyKey, JSON.stringify([pending('th_settled'), pending('th_pending')]));
    const { setItem } = Storage.prototype;
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function set(this: Storage, key, value) {
      if (value.length > (this.getItem(key)?.length ?? 0)) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      setItem.call(this, key, value);
    });
    expect(show(store)).toEqual(['th_pending', 'th_settled']);
    store.removePendingTransaction('th_settled');
    write.mockRestore();
    expect(show(await openTab())).toEqual(['th_pending']);
  });

  it('reads valid legacy transactions and X links while preserving their state', async () => {
    const store = await openTab();
    const token = pending('th_token', { kind: 'create_token', step: 'confirmed', meta: { name: 'MOON' } });
    const expired = pending('th_expired', { startedAt: Date.now() - store.PENDING_TRANSACTION_TIMEOUT_MS - 1 });
    const legacyEntries = JSON.stringify([token, expired, null]);
    localStorage.setItem(store.PENDING_TRANSACTIONS_STORAGE_KEY, legacyEntries);
    localStorage.setItem(store.LEGACY_X_LINK_CHANGES_STORAGE_KEY, JSON.stringify({
      ak_x_wallet: {
        kind: 'link', txHash: 'th_link', startedAt: Date.now(), username: 'moon',
      },
      ak_unlink: { kind: 'unlink', txHash: 'th_unlink', startedAt: Date.now() },
    }));

    expect(show(store)).toEqual(['th_link', 'th_token', 'th_unlink']);
    expect(JSON.parse(localStorage.getItem(store.PENDING_TRANSACTIONS_STORAGE_KEY)!))
      .toEqual([token]);
    expect(localStorage.getItem(store.LEGACY_X_LINK_CHANGES_STORAGE_KEY)).toContain('th_unlink');

    const reloaded = await openTab();
    expect(reloaded.findPendingTransaction({ kind: 'create_token' })).toEqual(token);
    expect(reloaded.findPendingTransaction({ account: 'ak_x_wallet' })).toMatchObject({
      txHash: 'th_link', kind: 'link_x', step: 'sent', meta: { username: 'moon' },
    });
    expect(reloaded.findPendingTransaction({ account: 'ak_unlink' })).toMatchObject({
      txHash: 'th_unlink', kind: 'unlink_x', step: 'sent', meta: { username: null },
    });
  });

  it('persists step updates without replacing the legacy source', async () => {
    const store = await openTab();
    const record = pending('th_legacy');
    const legacyKey = store.PENDING_TRANSACTIONS_STORAGE_KEY;
    localStorage.setItem(legacyKey, JSON.stringify([record]));
    expect(show(store)).toEqual([record.txHash]);

    store.resumePendingTransactions({ isMined: async () => true });
    await flush();

    const reloaded = await openTab();
    expect(reloaded.findPendingTransaction()).toEqual({ ...record, step: 'confirmed' });
    expect(JSON.parse(localStorage.getItem(legacyKey)!)).toEqual([record]);
    localStorage.removeItem(legacyKey);
    expect(show(await openTab())).toEqual([]);
  });

  it('shrinks legacy data on settlement while retaining unrelated entries', async () => {
    const store = await openTab();
    const legacyKey = store.PENDING_TRANSACTIONS_STORAGE_KEY;
    const original = [pending('th_removed'), pending('th_retained')];
    localStorage.setItem(legacyKey, JSON.stringify(original));
    expect(show(store)).toEqual(['th_removed', 'th_retained']);
    expect(localStorage.getItem(legacyKey)).toEqual(JSON.stringify(original));
    store.removePendingTransaction('th_removed');
    expect(show(await openTab())).toEqual(['th_retained']);
    expect(JSON.parse(localStorage.getItem(legacyKey)!)).toEqual([original[1]]);
    expect(show(await openTab())).toEqual(['th_retained']);
  });
});
