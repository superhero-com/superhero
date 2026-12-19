import { useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from 'jotai';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import {
  settleSubmittedTradeOperationAtom, submittedTradeOperationsAtom,
} from '@/atoms/tokenTradeAtoms';
import { CONFIG } from '@/config';
import { TxPayloadType, useTransactionNotification } from '@/features/transaction-notification';
import { useAeSdk } from '@/hooks/useAeSdk';
import { TRANSACTION_CHECK_TIMEOUT_MS } from '@/libs/sentTransaction';
import type { setupContractInstance } from '../libs/tokenTradeContract';
import { decodeTradeReceipt, getTradePayload, refreshTrade } from '../libs/tradeSettlement';
import {
  forgetOldTradeSettlements, listTradeJournal, observeTradeTransaction, reconcileTradeTransaction,
  subscribeToTradeJournal, TRADE_CONFIRMATION_POLL_MS, TRADE_RECOVERY_POLL_MS,
  type PendingTradeTransaction, type TradeJournalEntry, type TradeTransactionScope,
} from '../libs/tradeTransactionRecovery';

type ReadSale = Awaited<ReturnType<typeof setupContractInstance>>;
type Observation = Awaited<ReturnType<typeof observeTradeTransaction>>;

/** Treats a market whose check outlasts the limit as pending, so it cannot hold up the rest. */
function withinCheckLimit(check: Promise<boolean>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), TRANSACTION_CHECK_TIMEOUT_MS);
  });
  return Promise.race([check.catch(() => true), limit]).finally(() => clearTimeout(timer));
}

export const TradeRecoverySync = () => {
  const {
    activeAccount, activeNetwork, sdk, staticAeSdk,
  } = useAeSdk();
  const node = (sdk ?? staticAeSdk)?.api;
  const networkId = activeNetwork?.networkId ?? CONFIG.NETWORK;
  const queryClient = useQueryClient();
  const store = useStore();
  const { t } = useTranslation('trending');
  const {
    dismissInactiveNotificationOperation, notifyConfirmed, notifyError,
  } = useTransactionNotification();
  const settledHashes = useRef(new Set<string>());
  const scannedNetworks = useRef(new Set<string>());

  useLayoutEffect(() => {
    dismissInactiveNotificationOperation(networkId, activeAccount);
  }, [activeAccount, dismissInactiveNotificationOperation, networkId]);

  useEffect(() => {
    if (!node) return undefined;
    const settled = settledHashes.current;
    let stopped = false;
    let running = false;
    let rescan = false;
    let timer: ReturnType<typeof setTimeout>;
    // Outcomes that land together refresh their market once. Waiting for the whole pass instead
    // would hold every market behind its slowest check.
    const stale = new Map<string, TradeTransactionScope>();
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshStale = () => {
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
      stale.forEach((scope) => refreshTrade(queryClient, scope));
      stale.clear();
    };
    const refresh = ({ networkId: network, account, saleAddress }: TradeTransactionScope) => {
      stale.set(JSON.stringify([network, account, saleAddress]), {
        networkId: network, account, saleAddress,
      });
      refreshTimer ??= setTimeout(refreshStale);
    };
    const applyResult = (result: Observation) => {
      if (stopped || result.state === 'none' || result.state === 'pending') return;
      const { transaction } = result;
      if (settled.has(transaction.hash)) return;
      settled.add(transaction.hash);
      const activeWallet = store.get(activeAccountAtom) === transaction.account;
      const sale = queryClient.getQueriesData<ReadSale>({
        queryKey: ['tokenTrade', 'contracts', networkId, transaction.saleAddress],
      }).find(([, cached]) => cached)?.[1];
      const decoded = result.state === 'confirmed' || result.state === 'reverted'
        ? decodeTradeReceipt(transaction, result.receipt, sale?.contract) : {};
      refresh(transaction);
      if (result.state !== 'confirmed') {
        let message: string;
        if (result.state === 'rejected') message = t('tradePanel.rejected', { reason: result.reason });
        else {
          const reason = transaction.step === 'approval' && result.state === 'reverted'
            ? 'approvalReverted' : result.state;
          const failure = t(`tradePanel.${reason}`);
          message = decoded.revertReason ? `${failure} ${decoded.revertReason}` : failure;
        }
        const operation = store.set(settleSubmittedTradeOperationAtom, transaction.hash, 'failed', message);
        if (activeWallet && operation) notifyError(message, undefined, operation.notification);
        return;
      }
      const operation = store.set(settleSubmittedTradeOperationAtom, transaction.hash, 'confirmed');
      if (!activeWallet || !operation) return;
      const tokenName = transaction.token?.name ?? '';
      const tokenSymbol = transaction.token?.symbol ?? '';
      if (transaction.step === 'approval') {
        notifyConfirmed(getTradePayload(
          tokenName,
          tokenSymbol,
          transaction.saleAddress,
          'approval',
          operation.approvalAmount,
          operation.sellCancelled,
        ), operation.notification);
        return;
      }
      notifyConfirmed({
        type: transaction.step === 'buy' ? TxPayloadType.BuyToken : TxPayloadType.SellToken,
        tokenName,
        tokenSymbol,
        saleAddress: transaction.saleAddress,
        settled: decoded.settled,
      }, operation.notification);
    };

    const recover = async (transaction: PendingTradeTransaction, attached: boolean) => {
      if (attached) {
        const result = await reconcileTradeTransaction(transaction, node, () => !stopped);
        if (result.state !== 'none') {
          applyResult(result);
          return result.state === 'pending';
        }
      }
      if (stopped) return false;
      const result = await observeTradeTransaction(transaction, node);
      applyResult(result);
      return result.state === 'pending';
    };

    // An outcome another tab verified is taken as is, before this tab reads the node itself.
    const applySettlement = ({ transaction, settlement }: TradeJournalEntry) => {
      if (settlement && transaction.networkId === networkId) {
        applyResult({ ...settlement, transaction });
      }
    };

    const poll = async () => {
      const firstScan = !scannedNetworks.current.has(networkId);
      scannedNetworks.current.add(networkId);
      const own = store.get(submittedTradeOperationsAtom);
      const journal = new Map<string, PendingTradeTransaction>();
      listTradeJournal(networkId).forEach((entry) => {
        const { hash } = entry.transaction;
        if (!entry.settlement) journal.set(hash, entry.transaction);
        // Outcomes kept from before this tab was watching are not news to it, unless it sent them.
        else if (firstScan && !own[hash]) settled.add(hash);
        else applySettlement(entry);
      });
      forgetOldTradeSettlements().catch(() => {});
      const transactions = new Map(journal);
      // This tab's own broadcasts are read from the node even once their record is gone.
      Object.values(store.get(submittedTradeOperationsAtom)).forEach(({ transaction }) => {
        transactions.set(transaction.hash, transaction);
      });
      const jobs = Array.from(transactions.values())
        .filter(({ hash, networkId: network }) => network === networkId && !settled.has(hash))
        .map((transaction) => withinCheckLimit(
          recover(transaction, journal.has(transaction.hash)),
        ));
      return (await Promise.all(jobs)).some(Boolean);
    };
    // This tab's own broadcasts are checked as often as the submitting form used to poll.
    const pollInterval = () => (
      Object.values(store.get(submittedTradeOperationsAtom))
        .some(({ transaction }) => transaction.networkId === networkId)
        ? TRADE_CONFIRMATION_POLL_MS : TRADE_RECOVERY_POLL_MS
    );

    const scan = () => {
      clearTimeout(timer);
      if (running) {
        rescan = true;
        return;
      }
      running = true;
      poll().catch(() => false).then((pending) => {
        running = false;
        if (stopped) return;
        if (rescan) {
          rescan = false;
          scan();
        } else if (pending) timer = setTimeout(scan, pollInterval());
      });
    };

    const unsubscribe = subscribeToTradeJournal((entry) => {
      if (entry) applySettlement(entry);
      scan();
    });
    const unsubscribeOperations = store.sub(submittedTradeOperationsAtom, scan);
    scan();
    return () => {
      stopped = true;
      clearTimeout(timer);
      refreshStale();
      unsubscribe();
      unsubscribeOperations();
    };
  }, [networkId, node, notifyConfirmed, notifyError, queryClient, store, t]);

  return null;
};
