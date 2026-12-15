import { useEffect, useRef } from 'react';
import { useAtomValue } from 'jotai';
import { useQueryClient } from '@tanstack/react-query';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { CONFIG } from '@/config';
import { useTransactionNotification, TxPayloadType, type TxPayload } from '@/features/transaction-notification';
import { listPendingTransactions, onPendingTransactionSettled, subscribePendingTransactions } from '@/features/pending-transactions/store';
import { shortTipKey, shortTipTarget } from './shorts-tips';

/** App-level lifecycle continues after the modal or video unmounts, including reloads. */
export const ShortsTipSync = () => {
  const account = useAtomValue(activeAccountAtom);
  const queryClient = useQueryClient();
  const notification = useTransactionNotification();
  const { notificationState, dismissNotification } = notification;
  const live = useRef({ account, notification });
  live.current = { account, notification };
  useEffect(() => {
    const banner = notificationState;
    if ('payload' in banner && banner.payload?.type === TxPayloadType.Tip && banner.payload.account !== account) {
      dismissNotification();
    }
  }, [account, notificationState, dismissNotification]);
  useEffect(() => {
    const seen = new Map<string, string>();
    const canAnnounce = (id: string) => {
      const state = live.current.notification.notificationState;
      return state.status === 'idle' || ('payload' in state && state.payload?.type === TxPayloadType.Tip && state.payload.id === id);
    };
    const refresh = () => {
      listPendingTransactions({ kind: 'tip_short' }).forEach((tx) => {
        if (tx.account !== live.current.account || tx.meta.network !== CONFIG.NETWORK) return;
        const step = seen.get(tx.txHash);
        if (step === tx.step) return;
        seen.set(tx.txHash, tx.step);
        queryClient.invalidateQueries({ queryKey: shortTipKey(shortTipTarget(tx)) });
        if (!canAnnounce(tx.txHash)) return;
        const payload: TxPayload = { type: TxPayloadType.Tip, id: tx.txHash, account: tx.account };
        if (tx.step === 'confirmed') live.current.notification.notifyConfirmed(payload);
        else live.current.notification.notifyPending(payload);
      });
    };
    const stop = subscribePendingTransactions(refresh);
    const stopSettled = onPendingTransactionSettled(({ transaction: tx, outcome }) => {
      if (tx.kind !== 'tip_short') return;
      queryClient.invalidateQueries({ queryKey: shortTipKey(shortTipTarget(tx)) });
      if (tx.account !== live.current.account || tx.meta.network !== CONFIG.NETWORK
        || !canAnnounce(tx.txHash)) return;
      const payload: TxPayload = { type: TxPayloadType.Tip, id: tx.txHash, account: tx.account };
      if (outcome === 'failed') live.current.notification.notifyError('The tip transaction failed', payload);
      else if (outcome === 'timed_out' && tx.step === 'sent') {
        live.current.notification.notifyError('The tip is still awaiting confirmation. Check its transaction before sending again.', payload);
      }
    });
    refresh();
    return () => { stop(); stopSettled(); };
  }, [account, queryClient]);
  return null;
};
