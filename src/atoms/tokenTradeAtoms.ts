import {
  createClampedNumberJSONStorage,
  safeLocalJSONStorage,
  type SyncJSONNumberStorage,
} from '@/utils/jotaiSafeLocalStorage';
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import type { NotificationOperation } from '@/features/transaction-notification';
import type { SubmittedTokenOrder, TradeConfirmation } from '@/features/trending/libs/submittedTokenOrder';
import type { PendingTradeTransaction } from '@/features/trending/libs/tradeTransactionRecovery';

export type TradeDraft = {
  context: string;
  isBuying: boolean;
  isTokenA: boolean;
  input?: string;
  error?: string;
};

export const tradeDraftAtom = atom<TradeDraft>();
export type ActiveTradeOrder = {
  id: string;
  order: SubmittedTokenOrder;
  // A sell keeps the form locked while its approval settles, so the sell that follows is the
  // one shown.
  phase: 'preparing' | 'signing' | 'approving' | 'broadcast';
  step?: TradeConfirmation['step'];
};

export const activeTradeOrdersAtom = atom<Record<string, ActiveTradeOrder>>({});

export function isPreparingTrade(trade?: ActiveTradeOrder) {
  return Boolean(trade && trade.phase !== 'broadcast');
}

export type SubmittedTradeOperation = {
  transaction: PendingTradeTransaction;
  notification: NotificationOperation;
  draft: TradeDraft;
  approvalAmount?: string;
  /** The sell this approval was for was cancelled; its banner says the allowance stays. */
  sellCancelled?: boolean;
};

export const submittedTradeOperationsAtom = atom<Record<string, SubmittedTradeOperation>>({});

export const settleSubmittedTradeOperationAtom = atom(
  null,
  (get, set, hash: string, outcome: 'confirmed' | 'failed', error?: string) => {
    const operations = get(submittedTradeOperationsAtom);
    const operation = operations[hash];
    if (!operation) return undefined;
    const next = { ...operations };
    delete next[hash];
    set(submittedTradeOperationsAtom, next);
    set(tradeDraftAtom, (draft) => {
      if (draft !== operation.draft) return draft;
      if (outcome === 'failed') return { ...draft, error };
      if (operation.transaction.step === 'approval') return draft;
      return { context: draft.context, isBuying: draft.isBuying, isTokenA: false };
    });
    return operation;
  },
);

const tokenTradeSlippageStorage = createClampedNumberJSONStorage(
  safeLocalJSONStorage as SyncJSONNumberStorage,
  { min: 0, max: 50, writeFallback: 1 },
);

export const slippageAtom = atomWithStorage<number>('tokenTrade:slippage', 1, tokenTradeSlippageStorage);
