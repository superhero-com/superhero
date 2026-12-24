import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import type { Encoded, Node } from '@aeternity/aepp-sdk';

/** A contract call that is followed by the hash of its signed transaction. */
export type SentTransaction = Readonly<{
  networkId: string;
  account: string;
  contractAddress: string;
  hash: Encoded.TxHash;
  nonce: number | undefined;
  ttl: number;
}>;

type PostTransaction = Node['postTransaction'];
type NodeReceipt = NonNullable<Awaited<ReturnType<Node['getTransactionInfoByHash']>>['callInfo']>;
type NodeTransaction = Awaited<ReturnType<Node['getTransactionByHash']>>;
type ReadOptions = { abortSignal: AbortSignal };
export type TransactionReceipt = Pick<NodeReceipt, 'returnType' | 'returnValue' | 'log'>;
export type TransactionObservation =
  | { state: 'pending' }
  | { state: 'confirmed' | 'reverted'; receipt: TransactionReceipt }
  | { state: 'expired' | 'superseded' };

// Blocks above a height before reads at it no longer change with a microfork.
const SETTLED_DEPTH = 3;
export const TRANSACTION_CHECK_TIMEOUT_MS = 10_000;

function isMinedTransaction(mined: NodeTransaction, hash: Encoded.TxHash) {
  return mined.hash === hash && Number.isSafeInteger(mined.blockHeight)
    && mined.blockHeight >= 0 && mined.blockHash.startsWith('mh_');
}

async function readReceipt(
  transaction: SentTransaction,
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
  { account, nonce }: SentTransaction,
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

/** What the chain says about a sent transaction; a read that fails leaves it pending. */
export async function observeTransaction(
  transaction: SentTransaction,
  node: Node,
): Promise<TransactionObservation> {
  const pending = { state: 'pending' } as const;
  const options = { abortSignal: AbortSignal.timeout(TRANSACTION_CHECK_TIMEOUT_MS) };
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
      if (!mined) return { state: nonceUsed ? 'superseded' : 'expired' };
    }
    const receipt = await readReceipt(transaction, node, mined, options);
    if (receipt) return { state: receipt.returnType === 'ok' ? 'confirmed' : 'reverted', receipt };
  } catch {
    return pending;
  }
  return pending;
}

/** What the call returned, read as a Sophia `type`; undefined when it is something else. */
export function decodeReturnValue(receipt: TransactionReceipt, type: string | object) {
  try {
    return new ContractByteArrayEncoder().decodeWithType(
      receipt.returnValue as Encoded.ContractBytearray,
      new TypeResolver().resolveType(type),
    );
  } catch {
    return undefined;
  }
}

/** `node` with its own way to post; everything else still goes to the node. */
export function withPostTransaction(node: Node, postTransaction: PostTransaction): Node {
  return new Proxy(node, {
    get(target, key) {
      if (key === 'postTransaction') return postTransaction;
      const value: unknown = Reflect.get(target, key, target);
      // The SDK uses the wrapped node identity to cache protocol parameters.
      if (key === '_wrappedValue') return value ?? target;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Posts once, so a refusal is final; the SDK otherwise retries 400s and 5xx responses. */
export function postTransactionOnce(
  node: Node,
  body: Parameters<PostTransaction>[0],
  options: Parameters<PostTransaction>[1],
  abortSignal: AbortSignal,
) {
  const headers = { ...options?.requestOptions?.customHeaders };
  // `__no-retry` also skips the policy that strips this header before sending.
  delete headers['__retry-code'];
  // Nor does it wait in the SDK's per-account queue: its nonce came from the node's next nonce
  // (default strategy `max`), so every lower nonce had reached the node when it was built. Queued,
  // it could sit behind another feature's stalled post past its deadline.
  // eslint-disable-next-line no-underscore-dangle
  delete headers.__queue;
  return node.postTransaction(body, {
    ...options,
    requestOptions: { ...options?.requestOptions, customHeaders: { ...headers, '__no-retry': 'true' } },
    abortSignal,
  });
}

// How the node refuses a transaction it already has, in its pool or in a block. Browsers send a
// request again by themselves when the connection they reused was closed.
const ALREADY_SENT: unknown[] = ['already_known', 'already_accepted'];

// A 400 carrying the node's JSON reason is a refusal; anything else may have been accepted.
export function nodeRejection(error: unknown) {
  if (!(error instanceof Error) || !('statusCode' in error) || error.statusCode !== 400) return undefined;
  const body = (error as { response?: { parsedBody?: { reason?: unknown; errorCode?: unknown } } })
    .response?.parsedBody;
  if (typeof body?.reason !== 'string' || ALREADY_SENT.includes(body.errorCode)) return undefined;
  return typeof body.errorCode === 'string' ? `${body.reason} (${body.errorCode})` : body.reason;
}
