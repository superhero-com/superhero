export const PENDING_TRANSACTION_TIMEOUT_MS = 20 * 60_000;

const KINDS = [
  'timeline_like',
  'link_x', 'unlink_x', 'create_token', 'create_post', 'create_comment', 'tip_post', 'tip_short', 'trade',
] as const;

export type PendingTransactionKind = typeof KINDS[number];
export type PendingTransactionStep = 'sent' | 'confirmed';
export type PendingTransactionOutcome = 'settled' | 'timed_out' | 'failed';

export type PendingTransaction = {
  kind: PendingTransactionKind;
  account: string;
  txHash: string;
  startedAt: number;
  step: PendingTransactionStep;
  meta: Record<string, string | null>;
};

export type Order = { at: number; id: string };
export type Tracked = { transaction: PendingTransaction; tracking: Order | null };
export type Settlement = {
  outcome: PendingTransactionOutcome;
  result: Record<string, string | null>;
};
export type Operation = (
  | { type: 'track' | 'step'; record: Tracked }
  | { type: 'retire'; record: Tracked; settlement?: Settlement }
  | { type: 'retire-x'; account: string }
) & { order: Order };

export type Row = {
  xAccount?: string;
  record: Tracked;
  changed: Order;
  retired: boolean;
  settlement?: Settlement;
};

export type Snapshot = {
  rows: Map<string, Row>;
  xOrders: Map<string, Order>;
};

export const isXChange = ({ kind }: PendingTransaction) => kind === 'link_x' || kind === 'unlink_x';
export const expired = (at: number) => Date.now() - at > PENDING_TRANSACTION_TIMEOUT_MS;
export const isOrder = (order?: Order | null): order is Order => (
  Boolean(order && Number.isFinite(order.at) && typeof order.id === 'string' && order.id)
);
export const compare = (a: Order, b: Order) => (
  a.at - b.at || Number(a.id > b.id) - Number(a.id < b.id)
);
export const trackedOrder = ({ tracking, transaction }: Tracked) => (
  tracking ?? { at: transaction.startedAt, id: `!${transaction.txHash}` }
);
export const xAccountFor = (operation: Operation) => {
  if (operation.type === 'retire-x') return operation.account;
  const { transaction } = operation.record;
  return isXChange(transaction) ? transaction.account : undefined;
};

export function isPendingTransaction(value: unknown): value is PendingTransaction {
  const record = value as Partial<PendingTransaction> | null;
  return Boolean(
    record?.kind && KINDS.includes(record.kind)
    && typeof record.account === 'string' && record.account
    && typeof record.txHash === 'string' && record.txHash
    && Number.isFinite(record.startedAt)
    && (record.step === 'sent' || record.step === 'confirmed')
    && record.meta && typeof record.meta === 'object' && !Array.isArray(record.meta)
    && Object.values(record.meta).every((field) => field === null || typeof field === 'string'),
  );
}

export function isTracked(record?: Tracked | null): record is Tracked {
  return Boolean(record && isPendingTransaction(record.transaction)
    && (record.tracking === null || isOrder(record.tracking)));
}

export function sameTransaction(a: Tracked, b: Tracked): boolean {
  const { transaction: first } = a;
  const { transaction: second } = b;
  return a.tracking?.id === b.tracking?.id
    && first.txHash === second.txHash && first.startedAt === second.startedAt
    && first.kind === second.kind && first.account === second.account;
}

function supersedeXChanges(snapshot: Snapshot, account: string, order: Order) {
  snapshot.xOrders.set(account, order);
  snapshot.rows.forEach((row, hash) => {
    if (row.xAccount === account && compare(trackedOrder(row.record), order) < 0) {
      snapshot.rows.delete(hash);
    }
  });
}

export function applyOperation(snapshot: Snapshot, operation: Operation): void {
  const { order, type } = operation;
  const xAccount = xAccountFor(operation);
  const xOrder = xAccount === undefined ? undefined : snapshot.xOrders.get(xAccount);
  if (xAccount !== undefined && (type === 'track' || type === 'retire-x')) {
    if (xOrder && compare(order, xOrder) <= 0) return;
    supersedeXChanges(snapshot, xAccount, order);
  }
  if (type === 'retire-x') return;

  const { record } = operation;
  const hash = record.transaction.txHash;
  const row = snapshot.rows.get(hash);
  if (type === 'track') {
    if (row && compare(trackedOrder(row.record), order) >= 0) return;
  } else {
    if (xOrder && compare(trackedOrder(record), xOrder) < 0) return;
    if (row && (!sameTransaction(row.record, record) || row.retired)) return;
    // A tracked record with no row is gone: dropping its step keeps a stale
    // watcher from bringing a settled transaction back. A legacy record has
    // no track entry, so its first step is what creates the row.
    if (type === 'step' && (row ? compare(order, row.changed) <= 0 : record.tracking !== null)) return;
  }
  if (type === 'retire' && xAccount !== undefined && (!xOrder || compare(trackedOrder(record), xOrder) > 0)) {
    supersedeXChanges(snapshot, xAccount, trackedOrder(record));
  }
  snapshot.rows.set(hash, {
    xAccount,
    record,
    changed: order,
    retired: type === 'retire',
    settlement: type === 'retire' ? operation.settlement : undefined,
  });
}
