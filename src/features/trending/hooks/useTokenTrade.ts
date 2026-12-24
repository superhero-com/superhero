import type { TokenDto } from '@/api/generated/models/TokenDto';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import {
  activeTradeOrdersAtom, isPreparingTrade, settleSubmittedTradeOperationAtom, slippageAtom,
  submittedTradeOperationsAtom, tradeDraftAtom,
  type ActiveTradeOrder, type SubmittedTradeOperation, type TradeDraft,
} from '@/atoms/tokenTradeAtoms';
import { balanceAtom } from '@/atoms/walletAtoms';
import { useTransactionNotification, type NotificationOperation } from '@/features/transaction-notification';
import { useAeSdk } from '@/hooks/useAeSdk';
import { Decimal } from '@/libs/decimal';
import type { Encoded } from '@aeternity/aepp-sdk';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAtom, useAtomValue, useStore } from 'jotai';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';
import {
  calculateProtocolTokenReward, formatTradeUnits, MAX_TRADE_INPUT_LENGTH, parseTradeUnits,
  quoteTokenTrade,
} from '../libs/exactTokenTradeQuote';
import { executeSubmittedTrade, TradeQuoteChangedError, TradeSellNotStartedError } from '../libs/executeTokenTrade';
import type { SubmittedTokenOrder, TradeConfirmation } from '../libs/submittedTokenOrder';
import {
  fetchTokenSupply, fetchUserTokenBalance, setupContractInstance, setupSigningSale,
} from '../libs/tokenTradeContract';
import { getTradePayload } from '../libs/tradeSettlement';
import {
  getPendingTradeTransaction, getTradeSettlement, subscribeToTradeTransactions,
  TradeTransactionPendingError, TradeTransactionRejectedError,
} from '../libs/tradeTransactionRecovery';
import { useTokenTradeDraft } from './useTokenTradeDraft';

const FAILED_READ_RETRY_MS = 5000;
/** Nothing else repeats a failed read while the form stays open. */
const retryWhileFailing = {
  refetchInterval: ({ state }: { state: { status: string } }) => (
    state.status === 'error' ? FAILED_READ_RETRY_MS : false
  ),
};

export function useTokenTrade({ token }: { token: TokenDto }) {
  const {
    sdk, aeSdk, activeAccount, staticAeSdk,
  } = useAeSdk();
  const {
    draft, context, networkId, scopeKey, switchTradeView,
  } = useTokenTradeDraft(token.sale_address, token.address);
  const { isBuying, isTokenA, input } = draft;
  const { t } = useTranslation('trending');
  const readSdk = sdk ?? staticAeSdk;
  const node = readSdk?.api;
  const queryClient = useQueryClient();
  const store = useStore();
  const [slippage, setSlippage] = useAtom(slippageAtom);
  const activeOrders = useAtomValue(activeTradeOrdersAtom);
  const submissions = useAtomValue(submittedTradeOperationsAtom);
  const {
    beginNotificationOperation, dismissNotificationOperation, dismissInactiveNotificationOperation,
    notifyPending, notifyConfirmed, notifyError,
  } = useTransactionNotification();

  const scope = useMemo(() => ({
    networkId, account: activeAccount, saleAddress: token.sale_address,
  }), [networkId, activeAccount, token.sale_address]);
  const pendingOrder = activeOrders[scopeKey];
  const loadingTransaction = isPreparingTrade(pendingOrder);
  const owner = useMemo(() => Symbol(context), [context]);
  const currentOwner = useRef<symbol | undefined>(undefined);
  const cancelUnsentTrade = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    dismissInactiveNotificationOperation(networkId, activeAccount);
  }, [activeAccount, dismissInactiveNotificationOperation, networkId]);
  useLayoutEffect(() => {
    currentOwner.current = owner;
    return () => {
      currentOwner.current = undefined;
      cancelUnsentTrade.current?.();
      cancelUnsentTrade.current = undefined;
    };
  }, [owner]);

  const subscribe = useCallback((listener: () => void) => (
    activeAccount ? subscribeToTradeTransactions(scope, listener) : () => {}
  ), [activeAccount, scope]);
  const readRecoveryStatus = useCallback(() => {
    try {
      return activeAccount && getPendingTradeTransaction(scope) ? 'pending' : 'idle';
    } catch {
      return 'unavailable';
    }
  }, [activeAccount, scope]);
  const recoveryStatus = useSyncExternalStore(subscribe, readRecoveryStatus);

  const { data: sale } = useQuery({
    queryKey: ['tokenTrade', 'contracts', networkId, token.sale_address, token.address, activeAccount, readSdk === aeSdk],
    queryFn: () => setupContractInstance(readSdk, token, activeAccount),
    enabled: Boolean(token.sale_address && node
      && (!token.network_id || token.network_id === networkId)),
    staleTime: Infinity,
    ...retryWhileFailing,
  });
  const decimals = Number(token.decimals ?? 18);
  const balanceKey = useMemo(() => [
    'tokenTrade', 'balance', networkId, activeAccount, token.sale_address, token.address, decimals,
  ], [networkId, activeAccount, token.sale_address, token.address, decimals]);
  const { data: lastUserBalance, isError: userBalanceFailed } = useQuery({
    queryKey: balanceKey,
    queryFn: () => fetchUserTokenBalance(sale!, token, activeAccount),
    enabled: Boolean(sale && activeAccount),
    staleTime: 30_000,
    retry: false,
    ...retryWhileFailing,
  });
  // An approval is signed without checking the balance, so one that may be out of date is not
  // offered: a failed read drops it at once, hence no `retry` above.
  const userBalance = userBalanceFailed ? undefined : lastUserBalance;
  const aeBalanceKey = useMemo(
    () => ['tokenTrade', 'aeBalance', networkId, activeAccount],
    [networkId, activeAccount],
  );
  const { data: aeBalance } = useQuery({
    queryKey: aeBalanceKey,
    queryFn: () => readSdk.getBalance(activeAccount as Encoded.AccountAddress, { onNode: node }),
    enabled: Boolean(activeAccount && node),
    staleTime: 30_000,
    refetchOnWindowFocus: 'always',
    ...retryWhileFailing,
  });
  // The wallet's balance is not kept per network, so it only says when to read this one again.
  const walletBalance = useAtomValue(balanceAtom)[activeAccount];
  const seenWalletBalance = useRef({ account: activeAccount, balance: walletBalance });
  useEffect(() => {
    const seen = seenWalletBalance.current;
    seenWalletBalance.current = { account: activeAccount, balance: walletBalance };
    if (seen.account === activeAccount && seen.balance !== walletBalance) {
      queryClient.invalidateQueries({ queryKey: aeBalanceKey, exact: true });
    }
  }, [activeAccount, aeBalanceKey, queryClient, walletBalance]);
  const spendableAeBalance = useMemo(() => {
    if (aeBalance === undefined) return undefined;
    const balance = Decimal.from(formatTradeUnits(BigInt(aeBalance)));
    const available = balance.sub(balance.mul(Decimal.from(slippage).add(1)).div(100)).sub('0.001');
    return available.gt(0) ? available : Decimal.ZERO;
  }, [aeBalance, slippage]);
  const supplyKey = useMemo(
    () => ['tokenTrade', 'supply', networkId, token.sale_address],
    [networkId, token.sale_address],
  );
  const { data: chainSupply } = useQuery({
    queryKey: supplyKey,
    queryFn: () => fetchTokenSupply(sale!),
    enabled: Boolean(sale),
    staleTime: 30_000,
    ...retryWhileFailing,
  });
  // The indexer reporting a new supply is the cue to read the chain's again.
  const indexedSupply = useRef(token.total_supply);
  useEffect(() => {
    if (indexedSupply.current === token.total_supply) return;
    indexedSupply.current = token.total_supply;
    queryClient.invalidateQueries({ queryKey: supplyKey, exact: true });
  }, [queryClient, supplyKey, token.total_supply]);
  const supply = chainSupply ?? token.total_supply;
  const quote = useMemo(() => input && sale && quoteTokenTrade({
    supply, decimals, input, isBuying, isTokenA, slippage,
  }), [input, sale, supply, decimals, isBuying, isTokenA, slippage]) || undefined;
  const visibleQuote = loadingTransaction ? pendingOrder?.order : quote;
  const quotedAe = visibleQuote ? formatTradeUnits(visibleQuote.quotedAe) : undefined;
  const quotedTokens = visibleQuote
    ? formatTradeUnits(visibleQuote.tokenAmount, decimals)
    : undefined;
  const quotedPay = isBuying ? quotedAe : quotedTokens;
  const quotedReceive = isBuying ? quotedTokens : quotedAe;
  const tokenAInput = isTokenA ? input : quotedPay;
  const tokenBInput = isTokenA ? quotedReceive : input;
  const isInsufficientBalance = Boolean(quote && (isBuying
    ? (aeBalance !== undefined && spendableAeBalance !== undefined && (
      Decimal.from(quotedPay ?? 0).gt(spendableAeBalance) || quote.aeLimit > BigInt(aeBalance)
    ))
    : userBalance !== undefined
      && quote.tokenAmount > (parseTradeUnits(userBalance, decimals) ?? 0n)));
  const pendingTransaction = recoveryStatus === 'pending' || Object.values(submissions).some(({ transaction }) => (
    transaction.networkId === networkId && transaction.account === activeAccount
      && transaction.saleAddress === token.sale_address
  ));
  const canSubmit = Boolean(quote && chainSupply !== undefined && !isInsufficientBalance
    && !pendingOrder && !pendingTransaction && recoveryStatus !== 'unavailable'
    && (isBuying ? aeBalance !== undefined : userBalance !== undefined));

  const { name: tokenName, address: tokenAddress } = token;
  const symbol = token.symbol || tokenName || '';

  const placeTokenTradeOrder = async () => {
    if (!canSubmit || !input || !quote || !activeAccount) return;
    if (store.get(activeTradeOrdersAtom)[scopeKey] || store.get(tradeDraftAtom) !== draft) return;
    const order: SubmittedTokenOrder = Object.freeze({
      ...scope,
      ...quote,
      tokenAddress,
      tokenName,
      symbol,
      decimals,
      side: isBuying ? 'buy' : 'sell',
      inputSide: isTokenA ? 'pay' : 'receive',
      input,
      slippage,
    });
    const id = uuid();
    const cancellation = new AbortController();
    let phase: ActiveTradeOrder['phase'] = 'preparing';
    let approvalAmount: string | undefined;
    // The banner this order owns: the sell's signing step takes it over from the approval.
    let notification: NotificationOperation = { ...scope, id, step: order.side };
    let approval: SubmittedTradeOperation | undefined;
    const updateOrder = (nextPhase: typeof phase, step?: TradeConfirmation['step']) => {
      phase = nextPhase;
      store.set(activeTradeOrdersAtom, (current) => ({
        ...current,
        [scopeKey]: {
          id, order, phase, step,
        },
      }));
    };
    let submittedDraft = draft;
    const updateDraft = (changes: Partial<TradeDraft>) => {
      store.set(tradeDraftAtom, (current) => {
        if (current !== submittedDraft) return current;
        submittedDraft = { ...current, ...changes };
        return submittedDraft;
      });
    };
    const isActiveAccount = () => store.get(activeAccountAtom) === order.account;
    const assertCurrent = () => {
      if (cancellation.signal.aborted || currentOwner.current !== owner
        || !isActiveAccount() || store.get(tradeDraftAtom) !== submittedDraft) {
        throw new Error('Trade cancelled. Review the trade and try again.');
      }
    };
    const clearOrder = () => {
      store.set(activeTradeOrdersAtom, (current) => {
        if (current[scopeKey]?.id !== id) return current;
        const next = { ...current };
        delete next[scopeKey];
        return next;
      });
    };
    const payload = (step: TradeConfirmation['step'], amount?: string, sellCancelled?: boolean) => (
      getTradePayload(order.tokenName, order.symbol, order.saleAddress, step, amount, sellCancelled)
    );
    // A sell cancelled after its approval went out says the allowance stays, once that confirms.
    const reportCancelledSell = ({
      transaction, approvalAmount: amount,
    }: SubmittedTradeOperation) => {
      const operations = store.get(submittedTradeOperationsAtom);
      const pending = operations[transaction.hash];
      if (pending) {
        store.set(submittedTradeOperationsAtom, {
          ...operations, [transaction.hash]: { ...pending, sellCancelled: true },
        });
        return;
      }
      let confirmed = false;
      try {
        confirmed = getTradeSettlement(transaction, transaction.hash)?.state === 'confirmed';
      } catch {
        // An unreadable record says nothing about the approval.
      }
      if (confirmed && isActiveAccount()) {
        notifyConfirmed(payload('approval', amount, true), notification);
      } else dismissNotificationOperation(notification);
    };
    const cancel = () => {
      cancellation.abort();
      if (phase === 'broadcast') return;
      clearOrder();
      if (approval) reportCancelledSell(approval);
      else dismissNotificationOperation(notification);
    };
    updateOrder('preparing');
    updateDraft({ error: undefined });
    cancelUnsentTrade.current = cancel;

    try {
      const pending = getPendingTradeTransaction(scope);
      if (pending) throw new TradeTransactionPendingError(pending);
      // eslint-disable-next-line no-underscore-dangle
      const connectedAccounts = (aeSdk as any)?._accounts?.current;
      const signingSdk = Object.keys(connectedAccounts ?? {}).some((address) => address.startsWith('ak_'))
        ? aeSdk : staticAeSdk;
      if (!signingSdk || signingSdk.address !== order.account) {
        throw new Error('Wallet account changed. Wait for it to reconnect and try again.');
      }
      const signingSale = await setupSigningSale(signingSdk, order.saleAddress, sale);
      assertCurrent();
      await executeSubmittedTrade(signingSale, order, (confirmation) => {
        updateOrder('signing', confirmation.step);
        notification = { ...scope, id, step: confirmation.step };
        // The resulting limit, never the change, which can be negative.
        approvalAmount = confirmation.step === 'approval'
          ? formatTradeUnits(order.tokenAmount, order.decimals) : undefined;
        // Only a signature takes over the shared banner; earlier failures stay in the form.
        beginNotificationOperation(notification, payload(confirmation.step, approvalAmount));
      }, assertCurrent, (transaction) => {
        updateOrder(transaction.step === 'approval' ? 'approving' : 'broadcast', transaction.step);
        notification = { ...notification, hash: transaction.hash };
        const operation = {
          transaction, notification, draft: submittedDraft, approvalAmount,
        };
        if (transaction.step === 'approval') approval = operation;
        store.set(submittedTradeOperationsAtom, (current) => ({
          ...current, [transaction.hash]: operation,
        }));
        if (isActiveAccount()) {
          notifyPending(payload(transaction.step, approvalAmount), notification);
        }
      }, cancellation.signal);
    } catch (error) {
      const message = error instanceof Error ? error.message : t('tradePanel.failed');
      if (error instanceof TradeQuoteChangedError) {
        queryClient.invalidateQueries({
          queryKey: ['tokenTrade', 'supply', order.networkId, order.saleAddress], exact: true,
        });
      }
      const isCurrent = isActiveAccount() && currentOwner.current === owner
        && store.get(tradeDraftAtom) === submittedDraft;
      if (error instanceof TradeTransactionPendingError) {
        if (notification.hash !== error.transaction.hash) {
          dismissNotificationOperation(notification);
        }
      } else if (error instanceof TradeTransactionRejectedError) {
        const rejection = t('tradePanel.rejected', { reason: error.reason });
        const submission = store.set(
          settleSubmittedTradeOperationAtom,
          error.transaction.hash,
          'failed',
          rejection,
        );
        if (submission && isActiveAccount()) {
          notifyError(rejection, undefined, submission.notification);
        }
      } else if (error instanceof TradeSellNotStartedError) {
        if (isCurrent) updateDraft({ error: message });
      } else if (isCurrent) {
        updateDraft({ error: message });
        notifyError(message, undefined, notification);
      }
    } finally {
      if (cancelUnsentTrade.current === cancel) cancelUnsentTrade.current = undefined;
      clearOrder();
    }
  };

  const setTokenAmount = (amount: string | number | undefined, onPaySide: boolean) => {
    if (isPreparingTrade(store.get(activeTradeOrdersAtom)[scopeKey])) return;
    const value = amount === undefined ? undefined : String(amount);
    if (value && value.length > MAX_TRADE_INPUT_LENGTH) return;
    store.set(tradeDraftAtom, {
      context, isBuying, isTokenA: onPaySide, input: value,
    });
  };
  const currentPrice = visibleQuote
    ? Decimal.from(formatTradeUnits(visibleQuote.currentPrice))
    : Decimal.ZERO;
  const averageTokenPrice = visibleQuote
    ? Decimal.from(formatTradeUnits(visibleQuote.expectedAe)).div(quotedTokens || 0)
    : Decimal.from((isBuying ? token.price : token.sell_price) || 0);
  const priceChange = visibleQuote ? visibleQuote.nextPrice - visibleQuote.currentPrice : 0n;
  const priceImpactDiff = Decimal.from(
    formatTradeUnits(priceChange < 0n ? -priceChange : priceChange),
  );
  const priceImpactPercent = currentPrice.isZero
    ? Decimal.ZERO : priceImpactDiff.div(currentPrice).mul(100);
  const protocolTokenReward = isBuying && visibleQuote
    ? Decimal.from(formatTradeUnits(calculateProtocolTokenReward(visibleQuote.expectedAe))).prettify(2) : '0';

  return {
    tokenA: tokenAInput ? Number(tokenAInput) : undefined,
    tokenB: tokenBInput ? Number(tokenBInput) : undefined,
    tokenAInput,
    tokenBInput,
    isBuying,
    signingStep: pendingOrder?.step,
    aeLimit: visibleQuote ? formatTradeUnits(visibleQuote.aeLimit) : undefined,
    awaitingApproval: pendingOrder?.phase === 'approving',
    loadingTransaction,
    pendingTransaction,
    canSubmit,
    userBalance,
    slippage,
    errorMessage: recoveryStatus === 'unavailable' ? t('tradePanel.recoveryUnavailable') : draft.error,
    averageTokenPrice,
    priceImpactDiff,
    estimatedNextTokenPriceImpactDifferenceFormattedPercentage: priceImpactPercent.gt(1)
      ? priceImpactPercent.prettify(2) : priceImpactPercent.prettify(),
    protocolTokenReward,
    spendableAeBalance,
    isInsufficientBalance,
    switchTradeView,
    setTokenAmount,
    setSlippage,
    placeTokenTradeOrder,
  };
}
