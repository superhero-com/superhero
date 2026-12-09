import { TokenDto } from '@/api/generated/models/TokenDto';
import { transactionTypeAtom } from '@/atoms/transactionConfirmAtom';
import { CONFIG } from '@/config';
import { TxPayloadType, useTransactionNotification, type TxPayload } from '@/features/transaction-notification';
import { track } from '@/lib/journey';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import BigNumber from 'bignumber.js';
import { useAtom } from 'jotai';
import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { Decimal } from '../../../libs/decimal';
import {
  calculateBuyPrice,
  calculateBuyPriceWithAffiliationFee,
  calculateBuyTokensFromAE,
  calculateSellReturn,
  calculateSellTokensFromAE,
  toAe,
  toDecimals,
} from '../../../utils/bondingCurve';
import { PROTOCOL_DAO_AFFILIATION_FEE, PROTOCOL_DAO_TOKEN_AE_RATIO } from '../../../utils/constants';
import {
  fetchUserTokenBalance,
  getContractInstances,
  getTokenSymbolName,
  setupContractInstance,
} from '../libs/tokenTradeContract';
import { useTokenTradeStore } from './useTokenTradeStore';
import { OWNED_TOKENS_QUERY_KEY } from '../../../hooks/useOwnedTokens';
import { trackTokenTrade } from '../utils/pendingTrades';
import {
  buyWithBudget, ensureSellAllowance, sellWithMinimumReturn, TradeQuoteChangedError,
} from '../libs/executeTokenTrade';

interface UseTokenTradeProps {
  token: TokenDto;
}

export function useTokenTrade({ token }: UseTokenTradeProps) {
  const {
    sdk, aeSdk, activeAccount, staticAeSdk,
  } = useAeSdk();
  const queryClient = useQueryClient();
  const [, setTransactionType] = useAtom(transactionTypeAtom);
  const {
    notifySubmitted, notifyConfirmed, notifyError,
  } = useTransactionNotification();
  const store = useTokenTradeStore();

  const tokenRef = useRef<TokenDto>(token);
  const [errorMessage, setErrorMessage] = useState<string>();
  const submitting = useRef(false);
  // storeRef lets effects/callbacks always access the latest store without
  // listing `store` (a new object every render) as a reactive dependency.
  const storeRef = useRef(store);
  storeRef.current = store;

  const getConnectedWalletAddress = useCallback(() => {
    // eslint-disable-next-line no-underscore-dangle
    const currentAccounts = (aeSdk as any)?._accounts?.current || {};
    return Object.keys(currentAccounts)[0] as string | undefined;
  }, [aeSdk]);

  // Calculate next price using bonding curve
  const calculateNextPrice = useCallback((currentSupply: Decimal) => {
    try {
      const price = Decimal.from(
        toAe(
          calculateBuyPrice(
            new BigNumber(currentSupply.bigNumber),
            new BigNumber(1).multipliedBy(new BigNumber(10).pow(18)),
          ),
        ),
      );
      storeRef.current.updateNextPrice(price);
    } catch (error) {
      console.error('Error calculating bonding curve price:', error);
      storeRef.current.updateNextPrice(Decimal.ZERO);
    }
    // storeRef is a stable ref — intentionally omitted from deps
  }, []);

  // Calculate token cost based on bonding curve
  const calculateTokenCost = useCallback((
    amount?: number,
    _isBuying = false,
    _isUsingToken = false,
  ): number | undefined => {
    if (tokenRef.current.total_supply == null || tokenRef.current.total_supply === '') {
      storeRef.current.updateNextPrice(Decimal.ZERO);
      return undefined;
    }
    const tokenDecimals = tokenRef.current.decimals ?? 18;
    const tokenSupply = new BigNumber(tokenRef.current.total_supply);
    if (!tokenSupply.isFinite() || tokenSupply.isNegative()) return undefined;
    let currentSupply = Decimal.from(toAe(tokenSupply.toString()));

    if (!amount || amount <= 0) {
      calculateNextPrice(currentSupply); //
      return amount || 0;
    }

    const tokenAmountBigNumber = new BigNumber(toDecimals(amount, tokenDecimals).toString());
    let tokenAmountCostDecimal: Decimal;

    if (_isBuying) {
      if (_isUsingToken) {
        currentSupply = currentSupply.add(Decimal.from(amount));
        tokenAmountCostDecimal = Decimal.from(
          toAe(calculateBuyPriceWithAffiliationFee(tokenSupply, tokenAmountBigNumber)),
        );
      } else {
        // Rounded so the quote errs for the user: a buy never costs more than typed,
        // a sell (below) never pays less.
        tokenAmountCostDecimal = Decimal.from(
          calculateBuyTokensFromAE(tokenSupply, amount).toFixed(2, BigNumber.ROUND_DOWN),
        );
        currentSupply = currentSupply.add(tokenAmountCostDecimal.toStringWithoutPrecision());
      }
    } else if (_isUsingToken) {
      currentSupply = currentSupply.sub(Decimal.from(amount));
      tokenAmountCostDecimal = Decimal.from(
        toAe(calculateSellReturn(tokenSupply, tokenAmountBigNumber)),
      );
    } else {
      tokenAmountCostDecimal = Decimal.from(
        calculateSellTokensFromAE(tokenSupply, amount).toFixed(2, BigNumber.ROUND_UP),
      );
      currentSupply = currentSupply.sub(tokenAmountCostDecimal.toStringWithoutPrecision());
    }

    calculateNextPrice(currentSupply);
    return parseFloat(tokenAmountCostDecimal.toStringWithoutPrecision());
  }, [calculateNextPrice]);

  // Update token reference when prop changes
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // Setup contract instance when token or SDK changes
  const { data: contractInstances } = useQuery({
    queryKey: ['tokenTrade', 'contractSetup', token.sale_address, !!sdk, activeAccount],
    queryFn: async () => {
      if (!token.sale_address) return null;
      const currentSdk = sdk || staticAeSdk;
      if (!currentSdk) return null;

      try {
        return await setupContractInstance(currentSdk, token);
      } catch (error) {
        console.error('Error setting up contract instance:', error);
        return null;
      }
    },
    enabled: !!token.sale_address && !!(sdk || staticAeSdk),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  const getTokenSaleInstance = useCallback(
    () => {
      const instance = contractInstances?.tokenSaleInstance || getContractInstances().tokenSaleInstance;
      return instance?.address === tokenRef.current.sale_address ? instance : undefined;
    },
    [contractInstances?.tokenSaleInstance],
  );

  // Fetch user balance when account or contract changes
  const { data: fetchedUserBalance } = useQuery({
    queryKey: ['tokenTrade', 'userBalance', token.sale_address, activeAccount],
    queryFn: async () => {
      if (!contractInstances?.tokenSaleInstance || !activeAccount || !token) {
        return '0';
      }

      try {
        return await fetchUserTokenBalance(
          contractInstances.tokenSaleInstance,
          token,
          activeAccount,
        );
      } catch (error) {
        console.error('Error fetching user balance:', error);
        return '0';
      }
    },
    enabled: !!contractInstances?.tokenSaleInstance && !!activeAccount,
    staleTime: 30 * 1000, // 30 seconds
  });

  // Update user balance when fetched
  useEffect(() => {
    if (fetchedUserBalance !== undefined) {
      storeRef.current.updateUserBalance(fetchedUserBalance);
    }
  }, [fetchedUserBalance]);

  // Watch tokenA changes and calculate tokenB automatically
  useEffect(() => {
    const s = storeRef.current;
    if (
      !s.tokenAFocused
      || !tokenRef.current.sale_address
      || !contractInstances?.tokenSaleInstance
    ) {
      return;
    }
    if (s.tokenA === undefined || s.tokenA <= 0) {
      s.updateTokenB(undefined);
      return;
    }
    const calculatedTokenB = calculateTokenCost(
      s.tokenA,
      s.isBuying,
      !s.isBuying,
    );
    s.updateTokenB(calculatedTokenB);
    // storeRef is stable — use the individual reactive values as deps instead
  }, [store.tokenA, store.isBuying, store.tokenAFocused, calculateTokenCost, contractInstances?.tokenSaleInstance, token.total_supply, token.decimals, token.sale_address]);

  // Watch tokenB changes and calculate tokenA automatically
  useEffect(() => {
    const s = storeRef.current;
    if (
      s.tokenAFocused
      || !tokenRef.current.sale_address
      || !contractInstances?.tokenSaleInstance
    ) {
      return;
    }
    if (s.tokenB === undefined || s.tokenB <= 0) {
      s.updateTokenA(undefined);
      return;
    }
    const calculatedTokenA = calculateTokenCost(
      s.tokenB,
      s.isBuying,
      s.isBuying,
    );
    s.updateTokenA(calculatedTokenA);
    // storeRef is stable — use the individual reactive values as deps instead
  }, [store.tokenB, store.isBuying, store.tokenAFocused, calculateTokenCost, contractInstances?.tokenSaleInstance, token.total_supply, token.decimals, token.sale_address]);

  const resetFormState = useCallback(() => {
    store.resetFormData(true);
    setErrorMessage(undefined);
    store.updateLoadingTransaction(false);
  }, [store]);

  const switchTradeView = useCallback((newIsBuying: boolean) => {
    store.switchTradeView(newIsBuying);
    store.updateTokenA(undefined);
    store.updateTokenB(undefined);
  }, [store]);

  const updateToken = useCallback((newToken: TokenDto) => {
    tokenRef.current = newToken;
    store.updateToken(newToken);
    resetFormState();
  }, [resetFormState, store]);

  const setTokenAmount = useCallback((amount: number | undefined, isTokenA: boolean) => {
    if (isTokenA) {
      store.updateTokenA(amount);
      store.updateTokenAFocused(true);
    } else {
      store.updateTokenB(amount);
      store.updateTokenAFocused(false);
    }
  }, [store]);

  // Calculate protocol DAO reward for buying
  const protocolTokenReward = useCallback((): number => {
    if (!store.isBuying) return 0;
    const aeValue = store.isBuying ? store.tokenA || 0 : store.tokenB || 0;
    return Math.round(
      (1 - PROTOCOL_DAO_AFFILIATION_FEE) * PROTOCOL_DAO_TOKEN_AE_RATIO * aeValue * 100,
    ) / 100;
  }, [store.isBuying, store.tokenA, store.tokenB]);

  // Handle transaction completion
  const onTransactionComplete = useCallback(async (saleInstance: ReturnType<typeof getTokenSaleInstance>, tradeToken: TokenDto) => {
    queryClient.invalidateQueries({
      queryKey: ['TokensService.findByAddress', tradeToken.sale_address],
    });
    queryClient.invalidateQueries({
      queryKey: ['MiddlewareService.getTxsByScope', tradeToken.sale_address],
    });
    // The user's holdings changed — refresh "Owned Trends" immediately
    // instead of waiting for the background poll.
    queryClient.invalidateQueries({ queryKey: OWNED_TOKENS_QUERY_KEY });

    // Refetch user balance
    if (saleInstance && activeAccount) {
      const balance = await fetchUserTokenBalance(
        saleInstance,
        tradeToken,
        activeAccount,
      );
      store.updateUserBalance(balance);
      return balance;
    }
    return '0';
  }, [queryClient, activeAccount, store]);

  // The backend indexes a trade a while after it is mined: follow it until
  // then, so the token and the holdings refetch once they have it.
  const trackTrade = useCallback((txHash: unknown, side: 'buy' | 'sell', saleAddress: string) => {
    if (typeof txHash !== 'string' || !txHash || !activeAccount || !saleAddress) return;
    trackTokenTrade({
      account: activeAccount, txHash, saleAddress, side,
    });
  }, [activeAccount]);

  // Submit only within the accepted AE budget, then use mined execution events.
  const buy = useCallback(async (saleInstance = getTokenSaleInstance(), tradeToken = tokenRef.current) => {
    setErrorMessage(undefined);
    if (!saleInstance) {
      setErrorMessage('Contract not initialized');
      return false;
    }

    if (!store.tokenB || !store.tokenA || store.tokenB <= 0 || store.tokenA <= 0) {
      setErrorMessage('Amount not set');
      return false;
    }

    const symbol = tradeToken.symbol || tradeToken.name || '';
    const buyPayload: TxPayload = {
      type: TxPayloadType.BuyToken,
      tokenName: tradeToken.name || '',
      tokenSymbol: symbol,
      coinAmount: String(store.tokenA || 0),
      estimatedTokens: String(store.tokenB),
      saleAddress: tradeToken.sale_address,
    };

    store.updateLoadingTransaction(true);
    notifySubmitted(buyPayload);
    try {
      const result = await buyWithBudget(saleInstance, store.tokenB, store.tokenA, store.slippage) as any;
      notifyConfirmed(buyPayload);
      trackTrade(result?.hash, 'buy', tradeToken.sale_address);
      const events: any[] = result?.decodedEvents || [];
      const buyEvent = events.find((e: any) => e.name === 'Buy');
      const tokenMintEvent = events.find(
        (e: any) => e.name === 'Mint' && e.contract?.address === tradeToken.address,
      );
      const protocolMintEvent = events.find(
        (e: any) => e.name === 'Mint' && e.contract?.address !== tradeToken.address,
      );

      const sourceAmount = Decimal.from(toAe(buyEvent?.args[0] || '0'));
      const destAmount = Decimal.from(toAe(tokenMintEvent?.args[1] || '0'));
      const protocolReward = protocolMintEvent
        ? Decimal.from(toAe(protocolMintEvent.args[1]))
        : undefined;
      const protocolSymbol = protocolMintEvent
        ? await getTokenSymbolName(protocolMintEvent.contract.address, CONFIG.MIDDLEWARE_URL)
        : undefined;

      const balance = await onTransactionComplete(saleInstance, tradeToken);
      store.updateSuccessTxData({
        isBuying: true,
        symbol,
        protocolSymbol,
        sourceAmount,
        destAmount,
        protocolReward,
        userBalance: Decimal.from(balance),
      });
      track('token_buy_done');
      return true;
    } catch (error: any) {
      if (error instanceof TradeQuoteChangedError) {
        queryClient.invalidateQueries({ queryKey: ['TokensService.findByAddress'] });
      }
      setErrorMessage(error?.message || 'Buy transaction failed');
      notifyError(error?.message || 'Buy transaction failed');
      return false;
    } finally {
      store.updateLoadingTransaction(false);
    }
  }, [
    getTokenSaleInstance, onTransactionComplete, store, trackTrade,
    notifySubmitted, notifyConfirmed, notifyError, queryClient,
  ]);

  // Sell tokens
  const sell = useCallback(async (saleInstance = getTokenSaleInstance(), tradeToken = tokenRef.current) => {
    setErrorMessage(undefined);
    if (!saleInstance) {
      setErrorMessage('Contract not initialized');
      return false;
    }

    if (!store.tokenA || !store.tokenB || store.tokenA <= 0 || store.tokenB <= 0) {
      setErrorMessage('Amount not set');
      return false;
    }

    const symbol = tradeToken.symbol || tradeToken.name || '';

    store.updateLoadingTransaction(true);
    try {
      store.updateIsAllowSelling(true);

      const countTokenDecimals = await ensureSellAllowance(saleInstance, store.tokenA, () => notifySubmitted({
        type: TxPayloadType.ApproveAllowance,
        tokenName: tradeToken.name || '',
        tokenSymbol: symbol,
        amount: String(store.tokenA),
        stepNumber: 1,
        totalSteps: 2,
      }));

      store.updateIsAllowSelling(false);

      const sellPayload: TxPayload = {
        type: TxPayloadType.SellToken,
        tokenName: tradeToken.name || '',
        tokenSymbol: symbol,
        tokenAmount: String(store.tokenA),
        estimatedCoin: String(store.tokenB || 0),
        saleAddress: tradeToken.sale_address,
      };
      notifySubmitted(sellPayload);

      const sellResult = await sellWithMinimumReturn(saleInstance, countTokenDecimals, store.tokenB, store.slippage) as any;
      notifyConfirmed(sellPayload);
      trackTrade(sellResult?.hash, 'sell', tradeToken.sale_address);

      const userBalanceValue = await onTransactionComplete(saleInstance, tradeToken);
      store.updateSuccessTxData({
        isBuying: false,
        destAmount: Decimal.from(
          toAe(sellResult.decodedEvents.find((data: any) => data.name === 'Burn').args[1]),
        ),
        sourceAmount: Decimal.from(
          toAe(sellResult.decodedEvents.find((data: any) => data.name === 'Sell').args[0]),
        ),
        symbol: tradeToken.symbol || '',
        userBalance: Decimal.from(userBalanceValue),
      });
      track('token_sell_done');

      return true;
    } catch (error: any) {
      if (error instanceof TradeQuoteChangedError) {
        queryClient.invalidateQueries({ queryKey: ['TokensService.findByAddress'] });
      }
      setErrorMessage(error?.message || 'Sell transaction failed');
      notifyError(error?.message || 'Sell transaction failed');
      return false;
    } finally {
      store.updateIsAllowSelling(false);
      store.updateLoadingTransaction(false);
    }
  }, [
    getTokenSaleInstance, store, onTransactionComplete, trackTrade,
    notifySubmitted, notifyConfirmed, notifyError, queryClient,
  ]);

  const placeTokenTradeOrder = useCallback(async (tokenToTrade: TokenDto) => {
    if (submitting.current) return;
    submitting.current = true;
    setTransactionType('trade');
    store.setDesiredSlippage(store.slippage);
    store.updateLoadingTransaction(true);
    setErrorMessage(undefined);

    try {
      const connectedWalletAddress = getConnectedWalletAddress();
      const normalizedActiveAccount = typeof activeAccount === 'string' && activeAccount.startsWith('ak_')
        ? activeAccount
        : undefined;
      const normalizedConnectedWalletAddress = typeof connectedWalletAddress === 'string' && connectedWalletAddress.startsWith('ak_')
        ? connectedWalletAddress
        : undefined;

      // After refresh, wallet account sync can lag behind persisted account state.
      // Prefer wallet signer when available, otherwise fallback to static/deeplink signer.
      const signingSdk = normalizedConnectedWalletAddress ? aeSdk : staticAeSdk;
      if (!signingSdk || !normalizedActiveAccount) {
        throw new Error('Wallet not connected');
      }
      if (signingSdk.address !== normalizedActiveAccount) {
        throw new Error('Wallet account changed. Wait for it to reconnect and try again.');
      }

      tokenRef.current = tokenToTrade;
      store.updateToken(tokenToTrade);

      // Rebind contract calls to the signer SDK selected above.
      // This prevents undefined signer state right after page refresh.
      const { tokenSaleInstance: saleInstance } = await setupContractInstance(signingSdk, tokenToTrade, { forTrade: true });
      if (saleInstance.address !== tokenToTrade.sale_address) throw new Error('Token sale changed. Review the trade and try again.');

      // Keep this order bound to its own sale/signer, even if a background
      // setup for another token completes while the wallet is open.
      const succeeded = await (store.isBuying ? buy(saleInstance, tokenToTrade) : sell(saleInstance, tokenToTrade));
      if (succeeded) store.resetFormData();
    } catch (error: any) {
      setErrorMessage(error.message);
    } finally {
      submitting.current = false;
      store.updateLoadingTransaction(false);
      setTransactionType(null);
      // Preserve inputs on failure so an approved sell can be retried.
    }
  }, [aeSdk, staticAeSdk, activeAccount, getConnectedWalletAddress, store, buy, sell, setTransactionType]);

  return {
    // State
    tokenA: store.tokenA,
    tokenB: store.tokenB,
    tokenAFocused: store.tokenAFocused,
    isBuying: store.isBuying,
    isAllowSelling: store.isAllowSelling,
    loadingTransaction: store.loadingTransaction,
    nextPrice: store.nextPrice,
    userBalance: store.userBalance,
    slippage: store.slippage,
    errorMessage,
    successTxData: store.successTxData,

    // Computed values
    averageTokenPrice: store.averageTokenPrice,
    priceImpactDiff: store.priceImpactDiff,
    priceImpactPercent: store.priceImpactPercent,
    estimatedNextTokenPriceImpactDifferenceFormattedPercentage: store.estimatedNextTokenPriceImpactDifferenceFormattedPercentage,
    protocolTokenReward: protocolTokenReward(),
    spendableAeBalance: store.spendableAeBalance,
    isInsufficientBalance: store.isInsufficientBalance,

    // Contract instances
    contractInstances,

    // Actions
    resetFormState,
    switchTradeView,
    updateToken,
    setTokenAmount,
    setSlippage: store.updateSlippage,
    placeTokenTradeOrder,
    buy,
    sell,
  };
}
