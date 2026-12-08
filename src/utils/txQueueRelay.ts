import {
  decode, hash, rebuildUnpackedTx, Tag, unpackTx, verifySignature, type Encoded,
} from '@aeternity/aepp-sdk';
import { safeLocalStringStorage } from './jotaiSafeLocalStorage';

// A callback only transports a signature. The waiting caller owns validation,
// journaling, submission and execution status, including sponsored inner txs.
export const TX_QUEUE_RESULT_MESSAGE = 'superhero:transaction-result';
export const TX_QUEUE_ACK_MESSAGE = 'superhero:transaction-ack';
export const createSignRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)))
  .map((byte) => byte.toString(16).padStart(2, '0')).join('');
export type TransactionResponse = {
  type: typeof TX_QUEUE_RESULT_MESSAGE;
  id: string;
  networkId: string;
  status: 'completed' | 'cancelled';
  transaction?: string;
};

export function readTransactionResponse(value: unknown): TransactionResponse | null {
  try {
    if (typeof value === 'string' && value.length > 1_000_000) return null;
    const result = typeof value === 'string' ? JSON.parse(value) : value;
    if (!result || typeof result !== 'object'
      || result.type !== TX_QUEUE_RESULT_MESSAGE
      || typeof result.id !== 'string' || !result.id || result.id.length > 128
      || typeof result.networkId !== 'string'
      || !['completed', 'cancelled'].includes(result.status)
      || (result.status === 'completed' && (
        typeof result.transaction !== 'string' || !result.transaction.startsWith('tx_')
        || result.transaction.length > 1_000_000
      ))) return null;
    return result as TransactionResponse;
  } catch {
    return null;
  }
}

/** Some browsers expose BroadcastChannel but throw when it is constructed/used. */
export const createQueueChannel = (name: string): BroadcastChannel | null => {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(name);
  } catch {
    return null;
  }
};

export const postQueueMessage = (channel: BroadcastChannel | null, message: unknown) => {
  try { channel?.postMessage(message); } catch { /* Storage/postMessage/manual relay remain. */ }
};

/** Accept the wallet's refreshed nonce, never a changed action, account or signing domain. */
export function validateTransactionResponse(
  transaction: string,
  requested: Encoded.Transaction,
  address: string,
  networkId: string,
  innerTx: boolean,
): Encoded.Transaction {
  try {
    const unsigned = unpackTx(requested);
    const signed = unpackTx(transaction as Encoded.Transaction, Tag.SignedTx);
    const returned = signed.encodedTx;
    const normalized = 'nonce' in unsigned && 'nonce' in returned
      ? { ...returned, nonce: unsigned.nonce } : returned;
    const bytes = decode(rebuildUnpackedTx(returned));
    const prefix = new TextEncoder().encode(innerTx ? `${networkId}-inner_tx` : networkId);
    if (signed.signatures.length !== 1
      || rebuildUnpackedTx(normalized) !== requested
      || ![hash(bytes), bytes].some((payload) => verifySignature(new Uint8Array([...prefix, ...payload]), signed.signatures[0], address as Encoded.AccountAddress))) throw new Error('mismatch');
    return transaction as Encoded.Transaction;
  } catch {
    throw new Error('The wallet response does not match this transaction. Nothing was sent.');
  }
}

export const TX_QUEUE_PENDING_PREFIX = 'txQueue:pending:';

/** Markers older than this are dropped the next time a request starts. */
export const PENDING_MARKER_TTL_MS = 15 * 60 * 1000;

const pruneStaleMarkers = () => {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage;
    const now = Date.now();
    for (let i = raw.length - 1; i >= 0; i -= 1) {
      const key = raw.key(i);
      if (key?.startsWith(TX_QUEUE_PENDING_PREFIX)) {
        const ts = Number(String(raw.getItem(key)).split(':').pop());
        if (!Number.isFinite(ts) || now - ts > PENDING_MARKER_TTL_MS) raw.removeItem(key);
      }
    }
  } catch {
    // storage blocked: nothing to prune
  }
};

export const markSignRequestPending = (id: string) => {
  pruneStaleMarkers();
  safeLocalStringStorage.setItem(`${TX_QUEUE_PENDING_PREFIX}${id}`, `pending:${Date.now()}`);
};

/**
 * Called when the requesting tab stops waiting. The marker is kept (as "done")
 * rather than removed: a callback tab that shares storage must still see it,
 * so a late callback can leave without offering recovery for an expired request.
 */
export const clearSignRequestPending = (id: string) => {
  safeLocalStringStorage.setItem(`${TX_QUEUE_PENDING_PREFIX}${id}`, `done:${Date.now()}`);
};

export const isSignRequestDone = (id: string): boolean => (
  safeLocalStringStorage.getItem(`${TX_QUEUE_PENDING_PREFIX}${id}`)?.startsWith('done:') === true
);
