import {
  buildTxHash, type Encoded, type Node, Tag, unpackTx,
} from '@aeternity/aepp-sdk';
import { AccountChangedError } from '@/utils/pinSigner';
import {
  nodeRejection, observeTransaction, postTransactionOnce, withPostTransaction,
  type SentTransaction, type TransactionObservation,
} from './sentTransaction';

// About an hour. With the app's default, a call that was given up on could be mined weeks later.
const TTL_BLOCKS = 20;
const BROADCAST_TIMEOUT_MS = 15_000;
const RETRY_DELAYS_MS = [1_000, 3_000];
// Every 3 seconds for a minute, then every 15: a call that never arrived is followed for an hour.
const checkInterval = (checks: number) => (checks < 20 ? 3_000 : 15_000);

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** A contract call whose outcome is unknown, with the `details` its page needs once it is known. */
export type SentCall<Details> = SentTransaction & { key: string; details: Details };
export type SentCallOutcome = Exclude<TransactionObservation, { state: 'pending' }>;

/** Why a call was not sent: another one is unsettled, no storage for it, or the node's refusal. */
export class SendOnceError extends Error {
  constructor(readonly code: 'alreadySent' | 'notSaved' | 'refused', options?: ErrorOptions) {
    super(`Transaction not sent: ${code}`, options);
    this.name = 'SendOnceError';
  }
}

const storageKey = (key: string) => `sent-call:v1:${key}`;

export function getSentCall<Details>(key: string): SentCall<Details> | undefined {
  try {
    const sent = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null');
    return typeof sent?.hash === 'string' && Number.isSafeInteger(sent.ttl) ? sent : undefined;
  } catch {
    return undefined;
  }
}

/** Throws when the browser can't store it. */
export function saveSentCall(sent: SentCall<unknown>) {
  localStorage.setItem(storageKey(sent.key), JSON.stringify(sent));
}

export function forgetSentCall({ key, hash }: SentCall<unknown>) {
  if (getSentCall(key)?.hash === hash) localStorage.removeItem(storageKey(key));
}

/** Posts again when no answer came: the chain takes the same signed transaction only once. */
async function post(
  node: Node,
  body: Parameters<Node['postTransaction']>[0],
  options: Parameters<Node['postTransaction']>[1],
  [delay, ...later] = RETRY_DELAYS_MS,
): ReturnType<Node['postTransaction']> {
  try {
    return await postTransactionOnce(
      node,
      body,
      options,
      AbortSignal.timeout(BROADCAST_TIMEOUT_MS),
    );
  } catch (error) {
    const answered = (error as { statusCode?: number }).statusCode === 400;
    if (answered || delay === undefined) throw error;
    await pause(delay);
    return post(node, body, options, later);
  }
}

/** Posts a transaction that is signed already. Safe to repeat. */
export const postSigned = (node: Node, tx: Encoded.Transaction) => post(node, { tx }, undefined);

/**
 * Signs a contract call and sends it once. Throws only when it was not sent. Otherwise it is saved
 * under `key`, even if the node's answer was lost, and `followSentCall` finds out what became of
 * it. Until then `key` takes no other call.
 */
export async function sendCallOnce<Details>({
  key, details, node, networkId, account, contractAddress, call,
}: Omit<SentCall<Details>, 'hash' | 'nonce' | 'ttl'> & {
  node: Node;
  call: (options: {
    onNode: Node; waitMined: false; ttl: number; absoluteTtl: false;
  }) => Promise<unknown>;
}): Promise<void> {
  const ensureNoneSent = () => {
    if (getSentCall(key)) throw new SendOnceError('alreadySent');
  };
  ensureNoneSent();
  let sent: SentCall<Details> | undefined;
  const savingNode = withPostTransaction(node, (body, options) => {
    const rawTx = body.tx as Encoded.Transaction;
    const signed = unpackTx(rawTx, Tag.SignedTx).encodedTx;
    if (signed.tag !== Tag.ContractCallTx || signed.contractId !== contractAddress
      || signed.ttl < 1) {
      throw new Error('The signed transaction does not match the request.');
    }
    if (signed.callerId !== account) throw new AccountChangedError();
    // Again, in one go with saving: another tab can have sent one while this one was signed.
    ensureNoneSent();
    const saving = {
      key,
      details,
      networkId,
      account,
      contractAddress,
      hash: buildTxHash(rawTx),
      nonce: signed.nonce,
      ttl: signed.ttl,
    };
    try {
      saveSentCall(saving);
    } catch (cause) {
      throw new SendOnceError('notSaved', { cause });
    }
    sent = saving;
    return post(node, body, options);
  });
  try {
    await call({
      onNode: savingNode, waitMined: false, ttl: TTL_BLOCKS, absoluteTtl: false,
    });
  } catch (error) {
    if (!sent) throw error;
    if (nodeRejection(error) === undefined) return;
    forgetSentCall(sent);
    throw new SendOnceError('refused', { cause: error });
  }
}

const followed = new Map<string, Promise<SentCallOutcome>>();

/** Asks the chain about a sent call until it is settled. Never sends anything. */
export function followSentCall(sent: SentTransaction, node: Node): Promise<SentCallOutcome> {
  const running = followed.get(sent.hash);
  if (running) return running;
  const check = async (checks: number): Promise<SentCallOutcome> => {
    const seen = await observeTransaction(sent, node);
    if (seen.state !== 'pending') return seen;
    await pause(checkInterval(checks));
    return check(checks + 1);
  };
  const following = check(0).finally(() => followed.delete(sent.hash));
  followed.set(sent.hash, following);
  return following;
}
