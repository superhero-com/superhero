import {
  isLegacyKey, parseLocal, readLegacy, readLocal, storageKeys, writeLocal,
} from './legacy-storage';
import {
  applyOperation, compare, expired, isOrder, isTracked, isXChange, sameTransaction,
  trackedOrder, xAccountFor,
  type Operation, type Order, type Snapshot, type Tracked,
} from './storage-model';

// Every change is its own key, so no tab overwrites another's.
const JOURNAL_PREFIX = 'superhero:pending-transactions:journal:';
const journalKey = (operation: Operation) => JOURNAL_PREFIX + operation.order.id;

// Writes localStorage refused (full, say): still part of this tab's view, and retried.
const failed = new Map<string, Operation>();
let lastOrder = 0;

function journalOperations() {
  const operations = new Map(failed);
  storageKeys().filter((key) => key.startsWith(JOURNAL_PREFIX)).forEach((key) => {
    const value = parseLocal(readLocal(key)) as Operation | null;
    if (!value || !isOrder(value.order) || journalKey(value) !== key) return;
    if (value.type === 'retire-x') {
      if (typeof value.account !== 'string') return;
    } else if (!['track', 'step', 'retire'].includes(value.type) || !isTracked(value.record)) return;
    operations.set(key, value);
  });
  operations.forEach((operation, key) => {
    if (expired(operation.type === 'retire-x' ? operation.order.at : operation.record.transaction.startedAt)) {
      operations.delete(key);
      failed.delete(key);
      writeLocal(key, null);
    } else lastOrder = Math.max(lastOrder, operation.order.at);
  });
  return Array.from(operations.values()).sort((a, b) => compare(a.order, b.order));
}

export function nextOrder(): Order {
  journalOperations();
  lastOrder = Math.max(Date.now(), lastOrder + 0.001);
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, '0')).join('');
  return { at: lastOrder, id };
}

export function readTransactionStorage() {
  const snapshot: Snapshot = { rows: new Map(), xOrders: new Map() };
  journalOperations().forEach((operation) => applyOperation(snapshot, operation));
  const superseded = (record: Tracked) => {
    const order = isXChange(record.transaction) && snapshot.xOrders.get(record.transaction.account);
    return Boolean(order && compare(trackedOrder(record), order) < 0);
  };
  const entries = new Map<string, Tracked>();
  readLegacy((transaction) => {
    const legacy = { transaction, tracking: null };
    const row = snapshot.rows.get(transaction.txHash);
    return !superseded(legacy) && !(row?.retired && sameTransaction(row.record, legacy));
  }).forEach((transaction, hash) => {
    const legacy = { transaction, tracking: null };
    const row = snapshot.rows.get(hash);
    entries.set(hash, row && sameTransaction(legacy, row.record)
      ? { ...legacy, transaction: { ...transaction, step: row.record.transaction.step } }
      : legacy);
  });
  snapshot.rows.forEach(({ record, retired }, hash) => {
    if (record.tracking && !expired(record.transaction.startedAt)) {
      entries.delete(hash);
      if (!retired && !superseded(record)) entries.set(hash, record);
    }
  });

  const newestX = new Map<string, Tracked>();
  const obsoleteLegacy = new Map<string, Tracked>();
  const drop = (record: Tracked) => {
    entries.delete(record.transaction.txHash);
    if (!record.tracking) obsoleteLegacy.set(record.transaction.txHash, record);
  };
  entries.forEach((record) => {
    if (!isXChange(record.transaction)) return;
    const { account } = record.transaction;
    const previous = newestX.get(account);
    if (previous && compare(trackedOrder(previous), trackedOrder(record)) >= 0) {
      drop(record);
    } else {
      if (previous) drop(previous);
      newestX.set(account, record);
    }
  });
  if (obsoleteLegacy.size) {
    readLegacy((transaction) => {
      const obsolete = obsoleteLegacy.get(transaction.txHash);
      return !obsolete || !sameTransaction(obsolete, { transaction, tracking: null });
    });
  }
  return { entries, rows: snapshot.rows };
}

function saveJournal(key: string, operation: Operation) {
  if (writeLocal(key, JSON.stringify(operation))) failed.delete(key);
  else failed.set(key, operation);
}

export function hasUnfinishedPersistence(): boolean {
  return failed.size > 0;
}

export function retryFailedWrites(): void {
  journalOperations(); // Drops the failures that have since expired.
  failed.forEach((operation, key) => saveJournal(key, operation));
}

export function persistTransaction(operation: Operation): void {
  const { type } = operation;
  const xAccount = xAccountFor(operation);
  failed.forEach((previous, key) => {
    if (previous.type !== 'track' && previous.type !== 'step') return;
    const obsolete = (type === 'retire' && sameTransaction(previous.record, operation.record))
      || (type === 'step' && previous.type === 'step' && sameTransaction(previous.record, operation.record))
      || ((type === 'track' || type === 'retire-x') && xAccount !== undefined && xAccountFor(previous) === xAccount);
    if (obsolete) failed.delete(key);
  });
  saveJournal(journalKey(operation), operation);
}

export function listenForTransactionStorage(onChange: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === null || isLegacyKey(event.key) || event.key.startsWith(JOURNAL_PREFIX)) {
      onChange();
    }
  };
  const visible = () => {
    if (document.visibilityState === 'visible') onChange();
  };
  window.addEventListener('storage', storage);
  window.addEventListener('focus', onChange);
  document.addEventListener('visibilitychange', visible);
  onChange();
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener('focus', onChange);
    document.removeEventListener('visibilitychange', visible);
  };
}

export function clearTransactionStorage(): void {
  failed.clear();
  lastOrder = 0;
  storageKeys().filter((key) => isLegacyKey(key) || key.startsWith(JOURNAL_PREFIX))
    .forEach((key) => writeLocal(key, null));
}
