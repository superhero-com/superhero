import {
  buildTxHash, type AeSdkBase, type Encoded, Node, Tag, unpackTx,
} from '@aeternity/aepp-sdk';
import { API_BASE_URL, CONFIG } from '@/config';
import { readPostLike, validTimelineId } from '@/api/timelineLikes';
import {
  findPendingTransaction, listPendingTransactions, registerPendingExecutionObserver,
  registerPendingTransactionResolver, removePendingTransaction, trackPendingTransaction,
  type PendingTransaction,
} from '@/features/pending-transactions/store';
import {
  nodeRejection, observeTransaction, postTransactionOnce, withPostTransaction,
} from '@/libs/sentTransaction';
import { initializeContractTyped } from '@/libs/initializeContractTyped';
import { pinSigner } from '@/utils/pinSigner';
import aci from './TimelineLikes.aci.json';

export const currentLike = (tx: PendingTransaction) => tx.kind === 'timeline_like'
  && tx.meta.network === CONFIG.NETWORK && tx.meta.contract === CONFIG.TIMELINE_LIKES_CONTRACT
  && tx.meta.api === API_BASE_URL;

export const pendingLike = (postId: string, account: string) => findPendingTransaction({
  kind: 'timeline_like', account, match: (tx) => currentLike(tx) && tx.meta.postId === postId,
});

export async function likeExecution(tx: PendingTransaction) {
  if (!currentLike(tx)) return 'sent';
  const observed = await observeTransaction({
    account: tx.account,
    networkId: CONFIG.NETWORK,
    contractAddress: tx.meta.contract!,
    hash: tx.txHash as Encoded.TxHash,
    nonce: Number(tx.meta.nonce),
    ttl: Number(tx.meta.ttl),
  }, new Node(CONFIG.NODE_URL));
  if (observed.state === 'pending') return 'sent';
  return observed.state === 'confirmed' ? 'confirmed' : 'failed';
}

registerPendingExecutionObserver('timeline_like', likeExecution);
registerPendingTransactionResolver('timeline_like', async (tx) => {
  if (!currentLike(tx) || !tx.meta.postId || tx.step !== 'confirmed') return undefined;
  // Older ones go as soon as this one is confirmed. The API can settle this one before it has seen
  // any of them, and one left behind would then count as the newest.
  listPendingTransactions({
    kind: 'timeline_like',
    account: tx.account,
    match: (other) => currentLike(other) && other.meta.postId === tx.meta.postId
      && other.startedAt < tx.startedAt,
  }).forEach((older) => removePendingTransaction(older.txHash));
  const indexed = await readPostLike(tx.meta.postId, tx.account);
  return indexed.liked === (tx.meta.action === 'like')
    ? { postId: tx.meta.postId, count: String(indexed.count) } : undefined;
});

export async function sendPostLike(sdk: AeSdkBase, account: string, postId: string, like: boolean) {
  const address = CONFIG.TIMELINE_LIKES_CONTRACT;
  const assertReady = () => {
    if (!address || !validTimelineId(postId) || pendingLike(postId, account)?.step === 'sent') {
      throw new Error('Timeline like is unavailable or pending');
    }
  };
  assertReady();
  const action = like ? 'like' : 'unlike';
  const signer = pinSigner(sdk, account, undefined, { kind: action, postId });
  if ((await signer.getNodeInfo()).nodeNetworkId !== CONFIG.NETWORK) throw new Error('Wrong network');
  const contract = await initializeContractTyped(signer, { address, aci });
  const node = signer.api;
  let sent: string | undefined;
  // Record the signed hash before broadcast. An interrupted HTTP response
  // leaves a recoverable pending entry, never an automatic second payment.
  const savingNode = withPostTransaction(node, (body, options) => {
    const raw = body.tx as Encoded.Transaction;
    const call = unpackTx(raw, Tag.SignedTx).encodedTx;
    if (call.tag !== Tag.ContractCallTx || call.contractId !== address || call.callerId !== account
        || call.ttl < 1 || BigInt(call.amount) !== 0n
        // eslint-disable-next-line no-underscore-dangle
        || call.callData !== contract._calldata.encode('TimelineLikes', action, [postId])) {
      throw new Error('Unexpected signed timeline call');
    }
    assertReady();
    sent = buildTxHash(raw);
    trackPendingTransaction({
      kind: 'timeline_like',
      account,
      txHash: sent,
      meta: {
        postId,
        action,
        network: CONFIG.NETWORK,
        contract: address!,
        api: API_BASE_URL,
        nonce: String(call.nonce),
        ttl: String(call.ttl),
      },
    });
    return postTransactionOnce(node, body, options, AbortSignal.timeout(15000));
  });
  try {
    await contract.$call(action, [postId], {
      waitMined: false, ttl: 20, absoluteTtl: false, onNode: savingNode, amount: 0,
    });
  } catch (error) {
    if (!sent) throw error;
    if (nodeRejection(error) !== undefined) {
      removePendingTransaction(sent);
      throw error;
    }
  }
  if (!sent) throw new Error('Missing signed timeline call');
  return sent;
}
