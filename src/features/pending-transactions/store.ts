/**
 * Transactions on their way: sent, maybe mined, but not yet showing in the app.
 *
 * Most of what Superhero shows comes from the backend, which learns about a
 * transaction from its own indexer. Between broadcast and that moment the app
 * would show the state from before the transaction, as if it had not been
 * sent. Every transaction that can take that long is recorded here, from
 * broadcast until it is live. A reload picks the wait back up.
 *
 * The state lives in localStorage as one entry per change (see `storage.ts`),
 * which every tab folds in the same order, again whenever another tab writes.
 *
 * Each entry moves through the same steps, whatever it is:
 * - `sent`: broadcast, not yet in a block;
 * - `confirmed`: in a block, not yet showing in the app;
 * - then it is removed, and the settled listeners are told, once the resolver
 *   registered for its kind says it is live.
 *
 * Any page can ask "is something of mine still on its way?" with
 * `listPendingTransactions`, re-rendering on `usePendingTransactionsVersion`.
 * The one component that shows the wait is `PendingTransaction`.
 */

import { isTransactionMined } from '@/utils/apiRead';
import {
  hasUnfinishedPersistence, listenForTransactionStorage, nextOrder, persistTransaction,
  readTransactionStorage, retryFailedWrites, clearTransactionStorage,
} from './storage';
import {
  expired, sameTransaction, type Tracked,
  type PendingTransaction, type PendingTransactionKind, type PendingTransactionOutcome,
  type PendingTransactionStep, type Settlement,
} from './storage-model';

export { LEGACY_X_LINK_CHANGES_STORAGE_KEY, PENDING_TRANSACTIONS_STORAGE_KEY } from './legacy-storage';
export { PENDING_TRANSACTION_TIMEOUT_MS } from './storage-model';
export type {
  PendingTransaction, PendingTransactionKind, PendingTransactionOutcome, PendingTransactionStep,
} from './storage-model';

export const PENDING_TRANSACTION_POLL_MS = 10_000;

export type PendingTransactionSettledEvent = Settlement & { transaction: PendingTransaction };

/**
 * Whether a transaction is live in the app yet: a result when it is,
 * undefined when not yet. Throwing means "no answer", and it is asked again.
 */
export type PendingTransactionResolver = (
  transaction: PendingTransaction,
) => Promise<Record<string, string | null> | undefined>;

type WatchOptions = {
  /** In place of the resolver registered for the kind (tests, one-offs). */
  resolve?: PendingTransactionResolver;
  isMined?: (txHash: string) => Promise<boolean>;
};

type ResumeOptions = WatchOptions & { kind?: PendingTransactionKind | PendingTransactionKind[] };
let transactions = new Map<string, Tracked>();
let resumeWatching: (() => void) | undefined;
let retryTimer: ReturnType<typeof setInterval> | undefined;
type Watcher = {
  token: object;
  timer: ReturnType<typeof setInterval>;
  check: () => Promise<void>;
};

const watchers = new Map<string, Watcher>();
const resolvers = new Map<PendingTransactionKind, PendingTransactionResolver>();
type ExecutionObserver = (transaction: PendingTransaction) => Promise<'sent' | 'confirmed' | 'failed'>;
const executionObservers = new Map<PendingTransactionKind, ExecutionObserver>();

/** An execution-aware observer can also detect a reorg before indexing settles. */
export function registerPendingExecutionObserver(
  kind: PendingTransactionKind,
  observer: ExecutionObserver,
) {
  executionObservers.set(kind, observer);
}
const listeners = new Set<() => void>();
const settledListeners = new Set<(event: PendingTransactionSettledEvent) => void>();
let version = 0;
let loaded = false;

const emit = () => {
  version += 1;
  listeners.forEach((listener) => listener());
};

function announceSettlement(event: PendingTransactionSettledEvent) {
  settledListeners.forEach((listener) => {
    try {
      listener(event);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[pending-transactions] settled listener failed', err);
    }
  });
}

const stopWatching = (txHash: string) => {
  const watcher = watchers.get(txHash);
  if (watcher) clearInterval(watcher.timer);
  watchers.delete(txHash);
};

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  transactions = readTransactionStorage().entries;
}

function reconcile(announce = true, resume = true) {
  const { entries: next, rows } = readTransactionStorage();
  const settled: PendingTransactionSettledEvent[] = [];
  let changed = false;
  transactions.forEach((previous, hash) => {
    const current = next.get(hash);
    // Expiry prunes the stored entry, but its watcher still has to announce
    // the timeout (or a late result), so keep it until the watcher finishes.
    if (!current && watchers.has(hash) && expired(previous.transaction.startedAt)) {
      next.set(hash, previous);
    } else if (!current || !sameTransaction(previous, current)) {
      stopWatching(hash);
      changed = true;
      const row = rows.get(hash);
      if (row?.settlement && sameTransaction(row.record, previous)) {
        settled.push({ ...row.settlement, transaction: row.record.transaction });
      }
    } else if (current.transaction.step !== previous.transaction.step
      || JSON.stringify(current.transaction.meta) !== JSON.stringify(previous.transaction.meta)) {
      changed = true;
    }
  });
  if (next.size !== transactions.size) changed = true;
  transactions = next;
  settled.forEach(announceSettlement);
  if (announce && changed) emit();
  if (resume) resumeWatching?.();
}

function retryPersistence() {
  if (retryTimer !== undefined || !hasUnfinishedPersistence()) return;
  retryTimer = setInterval(() => {
    retryFailedWrites();
    reconcile();
    if (!hasUnfinishedPersistence()) {
      clearInterval(retryTimer);
      retryTimer = undefined;
    }
  }, PENDING_TRANSACTION_POLL_MS);
}

export function synchronizePendingTransactions(): () => void {
  const stop = listenForTransactionStorage(() => reconcile());
  return () => {
    resumeWatching = undefined;
    stop();
  };
}

const updateStep = (latest: Tracked, step: PendingTransactionStep) => {
  persistTransaction({ type: 'step', record: { ...latest, transaction: { ...latest.transaction, step } }, order: nextOrder() });
  retryPersistence();
  reconcile();
};

const finish = (
  txHash: string,
  outcome: PendingTransactionOutcome,
  result: Record<string, string | null>,
) => {
  const record = transactions.get(txHash);
  stopWatching(txHash);
  if (!record) return;
  const stored = readTransactionStorage().entries.get(txHash);
  // Before the time limit, a missing entry means another tab retired it and
  // reconcile replays its settlement. After it, the entry is pruned whether
  // or not anyone retired it, so announce it here.
  if (stored ? !sameTransaction(stored, record) : !expired(record.transaction.startedAt)) {
    reconcile();
    return;
  }
  transactions.delete(txHash);
  persistTransaction({
    type: 'retire', record, order: nextOrder(), settlement: { outcome, result },
  });
  retryPersistence();
  reconcile(false, false);
  // Listeners first, so anything they record (a settled X handle, say) is in
  // place for the re-render the emit below triggers.
  announceSettlement({ transaction: record.transaction, outcome, result });
  emit();
};

const watch = (txHash: string, options: WatchOptions = {}) => {
  stopWatching(txHash);
  const token = {};
  let checking = false;
  // A recheck asked for while a check was in flight: that check may have
  // asked before what prompted the recheck, so ask once more after it.
  let recheckQueued = false;
  // Undefined once it is finished, removed, or watched by a newer loop.
  const current = () => (
    watchers.get(txHash)?.token === token ? transactions.get(txHash) : undefined
  );

  const check = async (recheck = false) => {
    const record = current();
    if (!record) return;
    const { transaction } = record;
    if (expired(transaction.startedAt)) {
      finish(txHash, 'timed_out', {});
      return;
    }
    if (checking) {
      if (recheck) recheckQueued = true;
      return;
    }
    checking = true;
    try {
      const observe = executionObservers.get(transaction.kind);
      if (observe) {
        const step = await observe(transaction);
        const latest = current();
        if (!latest) return;
        if (step === 'failed') { finish(txHash, 'failed', {}); return; }
        if (latest.transaction.step !== step) {
          updateStep(latest, step);
        }
        if (step !== 'confirmed') return;
      } else if (transaction.step === 'sent') {
        let mined = false;
        try {
          mined = await (options.isMined ?? isTransactionMined)(txHash);
        } catch {
          // A failed read is not an answer; the next tick asks again.
        }
        const latest = current();
        if (mined && latest?.transaction.step === 'sent') {
          updateStep(latest, 'confirmed');
        }
      }
      const latest = current()?.transaction;
      const resolve = options.resolve ?? (latest && resolvers.get(latest.kind));
      if (!latest || !resolve) return;
      let result: Record<string, string | null> | undefined;
      try {
        result = await resolve(latest);
      } catch {
        return;
      }
      if (result && current()) finish(txHash, 'settled', result);
    } catch {
      // Missing execution evidence remains pending and is retried, never success.
    } finally {
      checking = false;
      if (recheckQueued) {
        recheckQueued = false;
        check(true);
      }
    }
  };

  watchers.set(txHash, {
    token,
    // Polls skip while a check is in flight; only rechecks queue up.
    timer: setInterval(() => { check(); }, PENDING_TRANSACTION_POLL_MS),
    check: () => check(true),
  });
  check();
};

/** For useSyncExternalStore: re-render when anything pending moves. */
export function subscribePendingTransactions(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Changes whenever anything pending does. */
export function pendingTransactionsVersion(): number {
  return version;
}

/** Runs once for each transaction that stops being pending. */
export function onPendingTransactionSettled(
  listener: (event: PendingTransactionSettledEvent) => void,
): () => void {
  settledListeners.add(listener);
  return () => { settledListeners.delete(listener); };
}

/** How to tell that a kind of transaction is live. One per kind. */
export function registerPendingTransactionResolver(
  kind: PendingTransactionKind,
  resolver: PendingTransactionResolver,
): void {
  resolvers.set(kind, resolver);
}

export type PendingTransactionFilter = {
  kind?: PendingTransactionKind | PendingTransactionKind[];
  account?: string | null;
  match?: (transaction: PendingTransaction) => boolean;
};

/** Everything pending that matches, newest first. */
export function listPendingTransactions(
  filter: PendingTransactionFilter = {},
): PendingTransaction[] {
  ensureLoaded();
  const kinds = filter.kind && (Array.isArray(filter.kind) ? filter.kind : [filter.kind]);
  return Array.from(transactions.values(), ({ transaction }) => transaction)
    .filter((transaction) => (!kinds || kinds.includes(transaction.kind))
      && (filter.account === undefined || transaction.account === filter.account)
      && (!filter.match || filter.match(transaction)))
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** The newest pending transaction that matches, if any. */
export function findPendingTransaction(
  filter: PendingTransactionFilter = {},
): PendingTransaction | null {
  return listPendingTransactions(filter)[0] ?? null;
}

/**
 * Record a broadcast transaction and watch it until it is live. Replaces an
 * entry with the same hash. `step: 'confirmed'` for one the wallet already
 * waited to see mined: what is left is the backend catching up.
 */
export function trackPendingTransaction(
  input: {
    kind: PendingTransactionKind;
    account: string;
    txHash: string;
    meta?: Record<string, string | null>;
    step?: PendingTransactionStep;
  },
  options: WatchOptions = {},
): PendingTransaction {
  ensureLoaded();
  const transaction: PendingTransaction = {
    kind: input.kind,
    account: input.account,
    txHash: input.txHash,
    startedAt: Date.now(),
    step: input.step ?? 'sent',
    meta: input.meta ?? {},
  };
  const order = nextOrder();
  const record = { transaction, tracking: order };
  persistTransaction({ type: 'track', record, order });
  retryPersistence();
  reconcile(false, false);
  emit();
  const current = transactions.get(transaction.txHash);
  if (current && sameTransaction(record, current)) watch(transaction.txHash, options);
  return transaction;
}

/** Forget a pending transaction without announcing it (it is known final). */
export function removePendingTransaction(txHash: string): void {
  ensureLoaded();
  stopWatching(txHash);
  const record = transactions.get(txHash) ?? readTransactionStorage().entries.get(txHash);
  if (!record) return;
  persistTransaction({ type: 'retire', record, order: nextOrder() });
  retryPersistence();
  reconcile();
}

/** Forget pending X changes for the wallet after a final action without a hash. */
export function retirePendingXChanges(account: string): void {
  ensureLoaded();
  persistTransaction({ type: 'retire-x', account, order: nextOrder() });
  retryPersistence();
  reconcile();
}

/**
 * Ask now, rather than at the next poll, whether what matches is live yet:
 * for when a screen has just loaded data that may already include it.
 */
export function recheckPendingTransactions(filter: PendingTransactionFilter = {}): void {
  listPendingTransactions(filter).forEach(({ txHash }) => {
    watchers.get(txHash)?.check();
  });
}

export function resumePendingTransactions(
  options: ResumeOptions = {},
): void {
  const resume = () => {
    listPendingTransactions({ kind: options.kind }).forEach(({ txHash }) => {
      if (!watchers.has(txHash)) watch(txHash, options);
    });
  };
  if (!options.kind) resumeWatching = resume;
  resume();
}

/** Test helper: forget everything, in memory and in storage. */
export function clearPendingTransactions(): void {
  Array.from(watchers.keys()).forEach(stopWatching);
  clearInterval(retryTimer);
  retryTimer = undefined;
  transactions.clear();
  loaded = false;
  resumeWatching = undefined;
  clearTransactionStorage();
  emit();
}
