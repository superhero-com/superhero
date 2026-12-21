import { expired, isPendingTransaction, type PendingTransaction } from './storage-model';

export const PENDING_TRANSACTIONS_STORAGE_KEY = 'superhero:pending-transactions:v1';
export const LEGACY_X_LINK_CHANGES_STORAGE_KEY = 'superhero:x-link-changes:v1';

export const isLegacyKey = (key: string) => key === PENDING_TRANSACTIONS_STORAGE_KEY
  || key === LEGACY_X_LINK_CHANGES_STORAGE_KEY;

export function storageKeys(): string[] {
  try {
    return Object.keys(window.localStorage);
  } catch {
    return [];
  }
}

export function readLocal(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, raw: string | null): boolean {
  try {
    if (raw === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

export function parseLocal(raw: string | null): unknown {
  try {
    return raw && JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function parseXChange(account: string, value: unknown) {
  const change = value as {
    kind?: unknown; txHash?: unknown; startedAt?: unknown; username?: unknown;
  } | null;
  if (change?.kind !== 'link' && change?.kind !== 'unlink') return undefined;
  return {
    kind: change.kind === 'link' ? 'link_x' : 'unlink_x',
    account,
    txHash: change.txHash,
    startedAt: change.startedAt,
    step: 'sent',
    meta: { username: typeof change.username === 'string' ? change.username : null },
  };
}

// The source stays authoritative while clients that still write it are open.
export function readLegacy(keep: (value: PendingTransaction) => boolean = () => true) {
  const records = new Map<string, PendingTransaction>();
  const include = (value: unknown) => {
    if (!isPendingTransaction(value) || expired(value.startedAt) || !keep(value)) return false;
    records.set(value.txHash, value);
    return true;
  };
  const edit = (key: string, raw: string | null, next: string | null) => {
    if (raw !== null && raw !== next && readLocal(key) === raw) writeLocal(key, next);
  };

  const xRaw = readLocal(LEGACY_X_LINK_CHANGES_STORAGE_KEY);
  const xChanges = parseLocal(xRaw);
  if (xChanges && typeof xChanges === 'object' && !Array.isArray(xChanges)) {
    const entries = Object.entries(xChanges);
    const retained = entries.filter(([account, value]) => include(parseXChange(account, value)));
    if (entries.length !== retained.length || !retained.length) {
      edit(
        LEGACY_X_LINK_CHANGES_STORAGE_KEY,
        xRaw,
        retained.length ? JSON.stringify(Object.fromEntries(retained)) : null,
      );
    }
  } else edit(LEGACY_X_LINK_CHANGES_STORAGE_KEY, xRaw, null);

  const raw = readLocal(PENDING_TRANSACTIONS_STORAGE_KEY);
  const entries = parseLocal(raw);
  if (Array.isArray(entries)) {
    const retained = entries.filter(include);
    if (entries.length !== retained.length || !retained.length) {
      edit(
        PENDING_TRANSACTIONS_STORAGE_KEY,
        raw,
        retained.length ? JSON.stringify(retained) : null,
      );
    }
  } else edit(PENDING_TRANSACTIONS_STORAGE_KEY, raw, null);
  return records;
}
