import { useEffect, useRef } from 'react';
import { useAtomValue } from 'jotai';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { timelinePostKey } from '@/api/timelineLikes';
import {
  listPendingTransactions, onPendingTransactionSettled, recheckPendingTransactions,
  subscribePendingTransactions, type PendingTransaction,
} from '@/features/pending-transactions/store';
import { useTransactionNotification, TxPayloadType } from '@/features/transaction-notification';
import { currentLike, pendingLike } from '../utils/timelineLikes';

const payloadFor = (tx: PendingTransaction) => ({
  type: TxPayloadType.TimelineLike, id: tx.meta.postId!, account: tx.account, like: tx.meta.action === 'like',
} as const);

// Mounted above the feed. Changing routes or reloading keeps watching the
// signed hash. Mined execution drives the UI while the API catches up.
export const TimelineLikeSync = () => {
  const account = useAtomValue(activeAccountAtom);
  const queryClient = useQueryClient();
  const { t } = useTranslation('social');
  const notifications = useTransactionNotification();
  const live = useRef(notifications);
  live.current = notifications;
  const { notificationState, dismissNotification } = notifications;
  useEffect(() => {
    if ('payload' in notificationState && notificationState.payload?.type === TxPayloadType.TimelineLike
        && notificationState.payload.account !== account) dismissNotification();
  }, [notificationState, account, dismissNotification]);

  useEffect(() => {
    const seen = new Map<string, string>();
    let timer: ReturnType<typeof setInterval> | undefined;
    const canShow = (tx: PendingTransaction) => {
      const banner = live.current.notificationState;
      return tx.account === account && (banner.status === 'idle' || ('payload' in banner
        && banner.payload?.type === TxPayloadType.TimelineLike
        && banner.payload.id === tx.meta.postId
        && banner.payload.account === tx.account));
    };
    const refresh = () => {
      const pending = listPendingTransactions({ kind: 'timeline_like', match: currentLike });
      const waiting = pending.some((tx) => tx.step === 'sent');
      if (waiting && !timer) {
        timer = setInterval(() => {
          recheckPendingTransactions({
            kind: 'timeline_like',
            match: (tx) => currentLike(tx) && tx.step === 'sent',
          });
        }, 2000);
      }
      if (!waiting && timer) { clearInterval(timer); timer = undefined; }
      pending.forEach((tx) => {
        if (seen.get(tx.txHash) === tx.step) return;
        seen.set(tx.txHash, tx.step);
        const newest = pendingLike(tx.meta.postId!, tx.account);
        if (newest?.txHash !== tx.txHash || !canShow(tx)) return;
        if (tx.step === 'confirmed') live.current.notifyConfirmed(payloadFor(tx));
        else live.current.notifyPending(payloadFor(tx));
      });
    };
    const stop = subscribePendingTransactions(refresh);
    const settled = onPendingTransactionSettled(({ transaction: tx, outcome, result }) => {
      if (!currentLike(tx)) return;
      seen.delete(tx.txHash);
      const queryKey = timelinePostKey(tx.meta.postId!, tx.account);
      if (outcome === 'settled' && result.postId && result.count) {
        queryClient.setQueryData(queryKey, {
          id: result.postId, count: Number(result.count), liked: tx.meta.action === 'like',
        });
      } else queryClient.invalidateQueries({ queryKey });
      if (outcome !== 'settled' && canShow(tx) && (outcome === 'failed' || tx.step === 'sent')) {
        live.current.notifyError(t(outcome === 'failed' ? 'postLayout.likeFailed' : 'postLayout.likeUnconfirmed'), payloadFor(tx));
      }
    });
    refresh();
    return () => { stop(); settled(); clearInterval(timer); };
  }, [account, queryClient, t]);
  return null;
};
