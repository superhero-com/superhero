import { Encoding, isAddressValid } from '@aeternity/aepp-sdk';
import {
  listPendingTransactions, registerPendingExecutionObserver, registerPendingTransactionResolver,
  trackPendingTransaction, type PendingTransaction,
} from '@/features/pending-transactions/store';
import { tipExecution, type TipReceipt } from '@/features/social/utils/tipExecution';
import { request, SHORTS_API } from './api';

export type ShortTipTarget = { network: string; contract: string; id: string };
export type ShortTipSummary = ShortTipTarget & {
  creator: string; totalTips: string; count: number; indexedHashes: string[];
};

export function shortTipPayload(target: ShortTipTarget) {
  if (!['ae_uat', 'ae_mainnet'].includes(target.network) || !isAddressValid(target.contract, Encoding.ContractAddress)
    || !/^[a-zA-Z0-9-]{1,80}$/.test(target.id)) throw new Error('Invalid Short tip target');
  return `TIP_SHORT:${target.network}:${target.contract}:${target.id}`;
}
export const shortTipKey = (target: ShortTipTarget) => ['short-tip-summary', SHORTS_API, target.network, target.contract, target.id];
export function pendingShortTips(target: ShortTipTarget) {
  const payload = shortTipPayload(target);
  return listPendingTransactions({
    kind: 'tip_short',
    match: (tx) => tx.meta.payload === payload && tx.meta.api === SHORTS_API
    && /^[1-9]\d{0,77}$/.test(tx.meta.amount || '') && isAddressValid(tx.txHash, Encoding.TxHash),
  });
}
export async function shortTipSummary(
  target: ShortTipTarget,
  signal?: AbortSignal,
): Promise<ShortTipSummary> {
  const hashes = pendingShortTips(target).map((tx) => tx.txHash).slice(0, 20);
  const summary = await request<ShortTipSummary>(`/${encodeURIComponent(target.id)}/tips?pending=${hashes.join(',')}`, undefined, undefined, { signal, timeout: 15000 });
  if (summary.network !== target.network || summary.contract !== target.contract
    || summary.id !== target.id || !isAddressValid(summary.creator, Encoding.AccountAddress)
    || !/^\d+(\.\d{1,18})?$/.test(summary.totalTips)
    || !Array.isArray(summary.indexedHashes) || summary.indexedHashes.some((hash) => !hashes.includes(hash))) throw new Error('Tip summary identity mismatch');
  return summary;
}
export function trackShortTip(receipt: TipReceipt, target: ShortTipTarget) {
  return trackPendingTransaction({
    kind: 'tip_short',
    account: receipt.account,
    txHash: receipt.txHash,
    step: 'sent',
    meta: {
      ...target,
      recipient: receipt.recipient,
      amount: receipt.amount,
      payload: receipt.payload,
      api: SHORTS_API,
    },
  });
}
export function shortTipTarget(tx: PendingTransaction): ShortTipTarget {
  return { network: tx.meta.network || '', contract: tx.meta.contract || '', id: tx.meta.id || '' };
}
registerPendingExecutionObserver('tip_short', (tx) => tipExecution({
  txHash: tx.txHash,
  account: tx.account,
  recipient: tx.meta.recipient || '',
  amount: tx.meta.amount || '',
  payload: tx.meta.payload || '',
  network: tx.meta.network || '',
}));
registerPendingTransactionResolver('tip_short', async (tx) => {
  if (tx.step !== 'confirmed' || tx.meta.api !== SHORTS_API) return undefined;
  const summary = await shortTipSummary(shortTipTarget(tx));
  return summary.indexedHashes.includes(tx.txHash) ? { id: summary.id } : undefined;
});
