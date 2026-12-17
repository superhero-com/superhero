/* eslint-disable max-classes-per-file */
import {
  buildTxHash, Tag, unpackTx,
  type Contract, type ContractMethodsBase, type Encoded, type Node,
} from '@aeternity/aepp-sdk';
import type { TradeConfirmation } from './submittedTokenOrder';
import { recordTradeCompletion } from './tradeSettlement';
import { reserveTradeMarket, whileMarketUnreserved, type SubmissionGuard } from './tradeSubmissionReservation';

export type TradeTransactionScope = Readonly<{
  networkId: string;
  account: string;
  saleAddress: string;
}>;
export type TradeTransactionStep = 'approval' | 'buy' | 'sell';
export type PendingTradeTransaction = Readonly<TradeTransactionScope & {
  hash: Encoded.TxHash;
  contractAddress: string;
  nonce: number | undefined;
  ttl: number;
  step: TradeTransactionStep;
  token?: Readonly<{
    address: string;
    name: string;
    symbol: string;
    decimals: number;
  }>;
}>;

type TradeContract = Contract<ContractMethodsBase>;
type CallOptions = NonNullable<Parameters<TradeContract['$call']>[2]>;
type TradeCallOptions = CallOptions & { tradeConfirmation?: TradeConfirmation };
type PostOptions = Parameters<Node['postTransaction']>[1];
type NodeReceipt = NonNullable<Awaited<ReturnType<Node['getTransactionInfoByHash']>>['callInfo']>;
/** The part of a verified receipt that the journal keeps for other tabs. */
export type TradeReceipt = Pick<NodeReceipt, 'returnType' | 'returnValue' | 'log'>;
type NodeTransaction = Awaited<ReturnType<Node['getTransactionByHash']>>;
type ReadOptions = { abortSignal: AbortSignal };
type SettlementOutcome =
  | { state: 'confirmed' | 'reverted'; receipt: TradeReceipt }
  | { state: 'expired' | 'superseded' }
  | { state: 'rejected'; reason: string };
export type TradeSettlement = Readonly<SettlementOutcome & { settledAt: number }>;
export type TradeJournalEntry = Readonly<{
  transaction: PendingTradeTransaction;
  settlement?: TradeSettlement;
}>;
type Reconciliation =
  | { state: 'none' }
  | { state: 'pending'; transaction: PendingTradeTransaction }
  | (SettlementOutcome & { transaction: PendingTradeTransaction });

export const TRADE_RECOVERY_POLL_MS = 5000;
export const TRADE_CONFIRMATION_POLL_MS = 1500;
const TRADE_TTL_BLOCKS = 20;
// Blocks above a height before reads at it no longer change with a microfork.
const SETTLED_DEPTH = 3;
const BROADCAST_TIMEOUT_MS = 15_000;
export const TRADE_CHECK_TIMEOUT_MS = 10_000;
const SETTLEMENT_RETENTION_MS = 24 * 60 * 60 * 1000;
const UNREADABLE_TRADE_STATUS = 'Saved trade status could not be read. Check your wallet activity before trading.';
const journalPrefix = 'trade:submission:v1:';
const storageKey = ({ networkId, account, saleAddress }: TradeTransactionScope) => (
  `${journalPrefix}${JSON.stringify([networkId, account, saleAddress])}`
);
const activeSubmissions = new Set<string>();
const journalChanges = new EventTarget();

export class TradeTransactionPendingError extends Error {
  constructor(readonly transaction: PendingTradeTransaction, cause?: unknown) {
    super('Trade transaction pending. Check its status before trying again.', { cause });
    this.name = 'TradeTransactionPendingError';
  }
}

export class TradeTransactionRejectedError extends Error {
  constructor(
    readonly transaction: PendingTradeTransaction,
    readonly reason: string,
    cause: unknown,
  ) {
    super(`The node rejected the transaction: ${reason}`, { cause });
    this.name = 'TradeTransactionRejectedError';
  }
}

export class TradeMarketBusyError extends Error {
  constructor() {
    super('A trade is already in progress.');
    this.name = 'TradeMarketBusyError';
  }
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isTradeHash(value: unknown): value is Encoded.TxHash {
  return typeof value === 'string' && /^th_\w+$/.test(value);
}

function parseReceipt(value: unknown): TradeReceipt {
  const { returnType, returnValue, log } = (value ?? {}) as Record<string, unknown>;
  if ((returnType !== 'ok' && returnType !== 'error' && returnType !== 'revert')
    || typeof returnValue !== 'string' || !Array.isArray(log)) {
    throw new Error(UNREADABLE_TRADE_STATUS);
  }
  return {
    returnType,
    returnValue,
    log: log.map((event) => {
      const { address, data, topics } = (event ?? {}) as Record<string, unknown>;
      if (typeof address !== 'string' || typeof data !== 'string' || !Array.isArray(topics)
        || !topics.every((topic) => typeof topic === 'string' && /^\d+$/.test(topic))) {
        throw new Error(UNREADABLE_TRADE_STATUS);
      }
      return { address, data, topics: topics.map((topic) => BigInt(topic)) };
    }),
  };
}

function parseSettlement(value: unknown): TradeSettlement {
  const {
    state, settledAt, receipt, reason,
  } = (value ?? {}) as Record<string, unknown>;
  if (!isPositiveSafeInteger(settledAt)) throw new Error(UNREADABLE_TRADE_STATUS);
  if (state === 'confirmed' || state === 'reverted') {
    const parsed = parseReceipt(receipt);
    if ((parsed.returnType === 'ok') !== (state === 'confirmed')) throw new Error(UNREADABLE_TRADE_STATUS);
    return { state, receipt: parsed, settledAt };
  }
  if (state === 'expired' || state === 'superseded') return { state, settledAt };
  if (state === 'rejected' && typeof reason === 'string') return { state, reason, settledAt };
  throw new Error(UNREADABLE_TRADE_STATUS);
}

/** The stored form of `outcome`: receipts carry bigint topics, which JSON cannot hold. */
function storedSettlement(outcome: SettlementOutcome, settledAt: number) {
  if (outcome.state === 'confirmed' || outcome.state === 'reverted') {
    const { returnType, returnValue, log } = outcome.receipt;
    return {
      state: outcome.state,
      settledAt,
      receipt: {
        returnType,
        returnValue,
        log: log.map(({ address, data, topics }) => ({
          address, data, topics: topics.map(String),
        })),
      },
    };
  }
  if (outcome.state === 'rejected') return { state: outcome.state, reason: outcome.reason, settledAt };
  return { state: outcome.state, settledAt };
}

function parseJournalEntry(key: string, saved: string | null): TradeJournalEntry | undefined {
  if (saved === null) return undefined;
  let record: (PendingTradeTransaction & { settlement?: unknown }) | null;
  try {
    record = JSON.parse(saved);
  } catch (cause) {
    throw new Error(UNREADABLE_TRADE_STATUS, { cause });
  }
  if (!record || storageKey(record) !== key || !isTradeHash(record.hash)
    || typeof record.contractAddress !== 'string' || !/^ct_\w+$/.test(record.contractAddress)
    || (record.step !== 'approval' && record.contractAddress !== record.saleAddress)
    || !['approval', 'buy', 'sell'].includes(record.step)
    || !isPositiveSafeInteger(record.ttl)) {
    throw new Error(UNREADABLE_TRADE_STATUS);
  }
  const { settlement, ...fields } = record;
  // Old records with a bad nonce can still be checked by their signed hash and TTL.
  const transaction = isPositiveSafeInteger(fields.nonce)
    ? fields : { ...fields, nonce: undefined };
  return settlement === undefined
    ? { transaction }
    : { transaction, settlement: parseSettlement(settlement) };
}

function readJournalEntry(scope: TradeTransactionScope) {
  const key = storageKey(scope);
  return parseJournalEntry(key, localStorage.getItem(key));
}

/** The trade that still holds this market: a settled record no longer does. */
export function getPendingTradeTransaction(
  scope: TradeTransactionScope,
): PendingTradeTransaction | undefined {
  const entry = readJournalEntry(scope);
  return entry && !entry.settlement ? entry.transaction : undefined;
}

export function getTradeSettlement(scope: TradeTransactionScope, hash: Encoded.TxHash) {
  const entry = readJournalEntry(scope);
  return entry?.transaction.hash === hash ? entry.settlement : undefined;
}

export function subscribeToTradeTransactions(scope: TradeTransactionScope, onChange: () => void) {
  const key = storageKey(scope);
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) onChange();
  };
  journalChanges.addEventListener(key, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    journalChanges.removeEventListener(key, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

function journalKeys() {
  return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
    .filter((key): key is string => Boolean(key?.startsWith(journalPrefix)));
}

/** Every readable record on `networkId`, pending or settled. */
export function listTradeJournal(networkId: string) {
  return journalKeys().flatMap((key) => {
    try {
      const entry = parseJournalEntry(key, localStorage.getItem(key));
      return entry?.transaction.networkId === networkId ? [entry] : [];
    } catch {
      // A damaged record must not block recovery for other markets.
      return [];
    }
  });
}

/**
 * Calls `onChange` on every journal change, with the record as it was written
 * when that is known. A settlement that the next trade overwrites at once still
 * arrives this way, after the record itself is gone.
 */
export function subscribeToTradeJournal(onChange: (entry?: TradeJournalEntry) => void) {
  const notify = (key: string, saved: string | null) => {
    let entry: TradeJournalEntry | undefined;
    try {
      entry = parseJournalEntry(key, saved);
    } catch {
      // A damaged record must not block the remaining markets from being rescanned.
    }
    onChange(entry);
  };
  const onLocalChange = (event: Event) => {
    const key = event instanceof CustomEvent ? event.detail : undefined;
    if (typeof key === 'string') notify(key, localStorage.getItem(key));
    else onChange();
  };
  const onStorage = (event: StorageEvent) => {
    const { key } = event;
    if (event.storageArea && event.storageArea !== localStorage) return;
    if (key === null) onChange();
    else if (key.startsWith(journalPrefix)) notify(key, event.newValue);
  };
  journalChanges.addEventListener('journal', onLocalChange);
  window.addEventListener('storage', onStorage);
  return () => {
    journalChanges.removeEventListener('journal', onLocalChange);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Resolves once `transaction` stops holding the market and its settling tab lets
 * go of it, with the settlement if the journal kept one.
 */
export function waitForTradeSettlement(transaction: PendingTradeTransaction, signal?: AbortSignal) {
  return new Promise<TradeSettlement | undefined>((resolve, reject) => {
    let stop = () => {};
    const finish = (settle: () => void) => {
      stop();
      settle();
    };
    const released = (settlement?: TradeSettlement) => {
      const { locks } = navigator;
      if (!locks) {
        resolve(settlement);
        return;
      }
      // The settling tab writes the outcome while it holds the market, before the lock is free.
      locks.request(storageKey(transaction), { mode: 'shared', signal }, () => undefined)
        .then(() => resolve(settlement), reject);
    };
    const check = () => {
      try {
        const entry = readJournalEntry(transaction);
        const current = entry?.transaction.hash === transaction.hash;
        if (current && !entry.settlement) return;
        finish(() => released(current ? entry.settlement : undefined));
      } catch (error) {
        finish(() => reject(error));
      }
    };
    const abort = () => finish(() => reject(signal?.reason));
    const unsubscribe = subscribeToTradeTransactions(transaction, check);
    signal?.addEventListener('abort', abort, { once: true });
    stop = () => {
      unsubscribe();
      signal?.removeEventListener('abort', abort);
    };
    if (signal?.aborted) abort();
    else check();
  });
}

function announceJournalChange(key: string) {
  journalChanges.dispatchEvent(new Event(key));
  journalChanges.dispatchEvent(new CustomEvent('journal', { detail: key }));
}

function saveTransaction(transaction: PendingTradeTransaction) {
  const existing = getPendingTradeTransaction(transaction);
  if (existing) throw new TradeTransactionPendingError(existing);
  const key = storageKey(transaction);
  localStorage.setItem(key, JSON.stringify(transaction));
  announceJournalChange(key);
}

function finalizeTransaction(transaction: PendingTradeTransaction, outcome: SettlementOutcome) {
  if (getPendingTradeTransaction(transaction)?.hash !== transaction.hash) return false;
  const key = storageKey(transaction);
  try {
    localStorage.setItem(key, JSON.stringify({
      ...transaction, settlement: storedSettlement(outcome, Date.now()),
    }));
  } catch {
    // An outcome that cannot be stored, for lack of room or shape, leaves other tabs to
    // their own node reads.
    localStorage.removeItem(key);
  }
  if (outcome.state === 'confirmed') recordTradeCompletion(transaction);
  announceJournalChange(key);
  return true;
}

/** Runs `run` only while no tab holds the market; `busy` otherwise. */
function whileMarketFree<T>(key: string, busy: () => T, run: () => T): Promise<T> {
  const { locks } = navigator;
  if (locks) return locks.request(key, { ifAvailable: true }, (lock) => (lock ? run() : busy()));
  return whileMarketUnreserved(key, busy, run);
}

/** Outcomes are kept for tabs that were open when they settled, not for good. */
export async function forgetOldTradeSettlements(now = Date.now()) {
  const isOld = (key: string) => {
    try {
      const settledAt = parseJournalEntry(key, localStorage.getItem(key))?.settlement?.settledAt;
      return settledAt !== undefined && now - settledAt > SETTLEMENT_RETENTION_MS;
    } catch {
      return false;
    }
  };
  await Promise.all(journalKeys().filter(isOld).map((key) => whileMarketFree(key, () => {}, () => {
    if (isOld(key)) localStorage.removeItem(key);
  })));
}

function isMinedTransaction(mined: NodeTransaction, hash: Encoded.TxHash) {
  return mined.hash === hash && Number.isSafeInteger(mined.blockHeight)
    && mined.blockHeight >= 0 && mined.blockHash.startsWith('mh_');
}

async function readReceipt(
  transaction: PendingTradeTransaction,
  node: Node,
  mined: NodeTransaction,
  options: ReadOptions,
) {
  if (!isMinedTransaction(mined, transaction.hash)) return undefined;
  let { nonce } = transaction;
  if (nonce === undefined) {
    const { tx } = mined;
    if (tx?.type !== 'ContractCallTx' || tx.callerId !== transaction.account
      || tx.contractId !== transaction.contractAddress || typeof tx.nonce !== 'number'
      || !Number.isSafeInteger(tx.nonce) || tx.nonce < 0) return undefined;
    nonce = tx.nonce;
  }
  const { callInfo } = await node.getTransactionInfoByHash(transaction.hash, options);
  if (callInfo?.callerId !== transaction.account || callInfo.callerNonce !== nonce
    || callInfo.contractId !== transaction.contractAddress || callInfo.height !== mined.blockHeight
    || !['ok', 'error', 'revert'].includes(callInfo.returnType)) return undefined;
  return callInfo;
}

function transactionNotFound(error: unknown) {
  return error instanceof Error && 'statusCode' in error && error.statusCode === 404
    && /transaction not found/i.test(error.message);
}

async function isNonceUsed(
  { account, nonce }: PendingTradeTransaction,
  node: Node,
  topBlockHeight: number,
  options: ReadOptions,
) {
  if (nonce === undefined || topBlockHeight < SETTLED_DEPTH) return false;
  try {
    const height = topBlockHeight - SETTLED_DEPTH;
    const settled = await node.getAccountByPubkeyAndHeight(account, height, options);
    return settled.id === account && Number.isSafeInteger(settled.nonce) && settled.nonce >= nonce;
  } catch {
    return false;
  }
}

export async function observeTradeTransaction(
  transaction: PendingTradeTransaction,
  node: Node,
): Promise<Reconciliation> {
  const pending = { state: 'pending', transaction } as const;
  const options = { abortSignal: AbortSignal.timeout(TRADE_CHECK_TIMEOUT_MS) };
  try {
    const status = await node.getStatus(options);
    if (status.networkId !== transaction.networkId) return pending;
    const lookup = () => node.getTransactionByHash(transaction.hash, options)
      .catch((error: unknown) => {
        if (transactionNotFound(error)) return undefined;
        throw error;
      });
    let mined = await lookup();
    if (!mined) {
      const { syncing, topBlockHeight } = status;
      if (syncing !== false || !Number.isSafeInteger(topBlockHeight)) return pending;
      const nonceUsed = await isNonceUsed(transaction, node, topBlockHeight, options);
      const expired = topBlockHeight - transaction.ttl >= SETTLED_DEPTH;
      if (!nonceUsed && !expired) return pending;
      mined = await lookup();
      if (!mined) return { state: nonceUsed ? 'superseded' : 'expired', transaction };
    }
    const receipt = await readReceipt(transaction, node, mined, options);
    if (receipt) {
      const state = receipt.returnType === 'ok' ? 'confirmed' : 'reverted';
      return { state, transaction, receipt };
    }
  } catch {
    return pending;
  }
  return pending;
}

export async function reconcileTradeTransaction(
  scope: TradeTransactionScope | PendingTradeTransaction,
  node: Node,
  isWatching: () => boolean = () => true,
): Promise<Reconciliation> {
  const transaction = getPendingTradeTransaction(scope);
  if (!transaction || ('hash' in scope && transaction.hash !== scope.hash)) return { state: 'none' };
  const key = storageKey(scope);
  const pending = { state: 'pending', transaction } as const;
  if (activeSubmissions.has(key)) return pending;
  const observation = await observeTradeTransaction(transaction, node);
  if (observation.state === 'pending' || observation.state === 'none') return observation;
  const finish = (): Reconciliation => {
    if (!isWatching()) return pending;
    return finalizeTransaction(transaction, observation) ? observation : { state: 'none' };
  };
  return whileMarketFree<Reconciliation>(key, () => pending, finish);
}

// A 400 carrying the node's JSON reason is a refusal; anything else may have been accepted.
function nodeRejection(error: unknown) {
  if (!(error instanceof Error) || !('statusCode' in error) || error.statusCode !== 400) return undefined;
  const body = (error as { response?: { parsedBody?: { reason?: unknown; errorCode?: unknown } } })
    .response?.parsedBody;
  if (typeof body?.reason !== 'string') return undefined;
  return typeof body.errorCode === 'string' ? `${body.reason} (${body.errorCode})` : body.reason;
}

type SubmissionContext = Readonly<{
  scope: TradeTransactionScope;
  guard: SubmissionGuard;
  signal?: AbortSignal;
}>;

async function runSubmission(
  { scope, guard, signal }: SubmissionContext,
  step: TradeTransactionStep,
  contract: TradeContract,
  method: string,
  args: unknown[],
  options: TradeCallOptions,
  assertCurrent: () => void,
  onBroadcast?: (transaction: PendingTradeTransaction) => void,
): Promise<PendingTradeTransaction> {
  const previous = getPendingTradeTransaction(scope);
  if (previous) throw new TradeTransactionPendingError(previous);
  const node = options.onNode ?? contract.$options.onNode;
  const account = options.onAccount ?? contract.$options.onAccount;
  const contractAddress = contract.$options.address;
  if (!contractAddress || account?.address !== scope.account
    || await node.getNetworkId() !== scope.networkId) {
    throw new Error('Wallet or network changed. Review the trade and try again.');
  }
  const submission: { signedHash?: Encoded.TxHash; transaction?: PendingTradeTransaction } = {};
  const submissionNode = new Proxy(node, {
    get(target, key) {
      if (key === 'postTransaction') {
        return async (body: Parameters<Node['postTransaction']>[0], postOptions?: PostOptions) => {
          if (submission.transaction) {
            throw new TradeTransactionPendingError(submission.transaction);
          }
          if (await node.getNetworkId() !== scope.networkId) {
            throw new Error('Wallet or network changed. Review the trade and try again.');
          }
          const raw = body.tx as Encoded.Transaction;
          const hash = buildTxHash(raw);
          const envelope = unpackTx(raw, Tag.SignedTx);
          const call = envelope.encodedTx;
          if (hash !== submission.signedHash || call.tag !== Tag.ContractCallTx) {
            throw new Error('The signed transaction does not match the trade.');
          }
          const order = options.tradeConfirmation?.order;
          const saved: PendingTradeTransaction = {
            networkId: scope.networkId,
            account: scope.account,
            saleAddress: scope.saleAddress,
            hash,
            contractAddress,
            nonce: call.nonce,
            ttl: call.ttl,
            step,
            token: order && {
              address: order.tokenAddress,
              name: order.tokenName,
              symbol: order.symbol,
              decimals: order.decimals,
            },
          };
          const deadline = AbortSignal.timeout(BROADCAST_TIMEOUT_MS);
          await guard(() => {
            assertCurrent();
            saveTransaction(saved);
            submission.transaction = saved;
            onBroadcast?.(saved);
          });
          // Posted once, so a refusal is final; the SDK otherwise retries 400s and 5xx responses.
          const headers = { ...postOptions?.requestOptions?.customHeaders };
          // `__no-retry` also skips the policy that strips this header before sending.
          delete headers['__retry-code'];
          // Nor does it wait in the SDK's per-account queue: the market lock already orders this
          // post, and its nonce came from the node's next nonce (default strategy `max`), so every
          // lower nonce had reached the node when it was built. Queued, it could sit behind
          // another feature's stalled post past its deadline, holding the market.
          // eslint-disable-next-line no-underscore-dangle
          delete headers.__queue;
          return target.postTransaction(body, {
            ...postOptions,
            requestOptions: { ...postOptions?.requestOptions, customHeaders: { ...headers, '__no-retry': 'true' } },
            abortSignal: deadline,
          });
        };
      }
      const value: unknown = Reflect.get(target, key, target);
      // The SDK uses the wrapped node identity to cache protocol parameters.
      if (key === '_wrappedValue') return value ?? target;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const submissionAccount = new Proxy(account, {
    get(target, key) {
      if (key === 'signTransaction') {
        return async (...[tx, signOptions]: Parameters<typeof target.signTransaction>) => {
          assertCurrent();
          if (signOptions?.networkId !== scope.networkId) {
            throw new Error('Wallet or network changed. Review the trade and try again.');
          }
          const requested = unpackTx(tx, Tag.ContractCallTx);
          if (requested.callerId !== scope.account
            || requested.contractId !== contractAddress || requested.ttl < 1) {
            throw new Error('The signing request does not match the trade.');
          }
          // The in-page and deep-link wallets close their prompt on `signal`; the extension's
          // RPC account ignores it, and a late signature is refused below. The SDK's option
          // type does not list it.
          const withdrawable = { ...signOptions, signal } as typeof signOptions;
          const signed = await target.signTransaction(tx, withdrawable);
          assertCurrent();
          const call = unpackTx(signed, Tag.SignedTx).encodedTx;
          if (call.tag === Tag.ContractCallTx && !isPositiveSafeInteger(call.nonce)) {
            throw new Error('The wallet returned an invalid transaction nonce. Try again.');
          }
          // Delegated wallets may refresh the nonce when returning the signature.
          if (call.tag !== Tag.ContractCallTx || Object.keys(requested).some((name) => {
            const field = name as keyof typeof requested;
            return field !== 'nonce' && call[field] !== requested[field];
          })) throw new Error('The signed transaction does not match the trade.');
          submission.signedHash = buildTxHash(signed);
          return signed;
        };
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  assertCurrent();
  let hash: Encoded.TxHash;
  try {
    ({ hash } = await contract.$call(method, args, {
      ...options,
      onNode: submissionNode,
      onAccount: submissionAccount,
      waitMined: false,
      confirm: false,
      absoluteTtl: false,
      ttl: TRADE_TTL_BLOCKS,
    }));
  } catch (error) {
    const { transaction } = submission;
    if (!transaction) throw error;
    const reason = nodeRejection(error);
    if (reason === undefined) throw new TradeTransactionPendingError(transaction, error);
    try {
      await guard(() => finalizeTransaction(transaction, { state: 'rejected', reason }));
    } catch {
      throw new TradeTransactionPendingError(transaction, error);
    }
    throw new TradeTransactionRejectedError(transaction, reason, error);
  }
  const { transaction } = submission;
  if (!transaction) throw new Error('Trade did not reach the transaction broadcast boundary.');
  if (hash !== transaction.hash) {
    throw new TradeTransactionPendingError(transaction, new Error('The node returned a different transaction hash.'));
  }
  return transaction;
}

type SubmissionArguments = Parameters<typeof runSubmission> extends [
  SubmissionContext, ...infer Args,
] ? Args : never;
export type LockedTradeSubmit = (...args: SubmissionArguments) => Promise<PendingTradeTransaction>;

/**
 * Runs `run` while this tab holds the market: from the journal check through
 * signing to the broadcast, and nothing after. Settling is `reconcileTradeTransaction`'s.
 */
export async function withTradeSubmissionLock<T>(
  scope: TradeTransactionScope,
  run: (submit: LockedTradeSubmit) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const key = storageKey(scope);
  const busy = () => {
    const pending = getPendingTradeTransaction(scope);
    if (pending) throw new TradeTransactionPendingError(pending);
    throw new TradeMarketBusyError();
  };
  if (activeSubmissions.has(key)) return busy();
  activeSubmissions.add(key);
  const execute = async (guard: SubmissionGuard) => {
    const pending = getPendingTradeTransaction(scope);
    if (pending) throw new TradeTransactionPendingError(pending);
    signal?.throwIfAborted();
    let broadcasting = false;
    let cancel: (() => void) | undefined;
    const cancelled = new Promise<never>((_resolve, reject) => {
      cancel = () => { if (!broadcasting) reject(signal?.reason); };
      signal?.addEventListener('abort', cancel, { once: true });
    });
    try {
      const submit: LockedTradeSubmit = async (
        step,
        contract,
        method,
        args,
        options,
        assertCurrent,
        onBroadcast,
      ) => {
        const assertActive = () => {
          signal?.throwIfAborted();
          assertCurrent();
        };
        const registerBroadcast = (transaction: PendingTradeTransaction) => {
          broadcasting = true;
          onBroadcast?.(transaction);
        };
        try {
          return await runSubmission(
            { scope, guard, signal },
            step,
            contract,
            method,
            args,
            options,
            assertActive,
            registerBroadcast,
          );
        } finally {
          broadcasting = false;
        }
      };
      return await Promise.race([run(submit), cancelled]);
    } finally {
      if (cancel) signal?.removeEventListener('abort', cancel);
    }
  };
  try {
    const { locks } = navigator;
    if (locks) {
      return await locks.request(
        key,
        { ifAvailable: true },
        async (lock) => (lock ? execute((write) => write()) : busy()),
      );
    }
    const reservation = await reserveTradeMarket(key);
    if (!reservation) return busy();
    try {
      return await execute(reservation.guard);
    } finally {
      // A lost lease can safely expire if the browser can no longer write it.
      await reservation.release().catch(() => {});
    }
  } finally {
    activeSubmissions.delete(key);
    journalChanges.dispatchEvent(new Event('journal'));
  }
}
