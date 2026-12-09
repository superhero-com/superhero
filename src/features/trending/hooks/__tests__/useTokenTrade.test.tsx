import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import { Decimal } from '@/libs/decimal';
import { TransactionNotificationProvider } from '@/features/transaction-notification/transaction-notification.context';
import { useTokenTrade } from '../useTokenTrade';

const mockUseTokenTradeStore = vi.fn();
const mockSetupContractInstance = vi.fn();
const mockFetchUserTokenBalance = vi.fn();
const mockGetTokenSymbolName = vi.fn();
const mockGetContractInstances = vi.fn();
const mockTrackTokenTrade = vi.fn();
const mockBuyWithBudget = vi.fn();
const mockEnsureSellAllowance = vi.fn();
const mockSellWithMinimumReturn = vi.fn();

vi.mock('../../libs/executeTokenTrade', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../libs/executeTokenTrade')>(),
  buyWithBudget: (...args: any[]) => mockBuyWithBudget(...args),
  ensureSellAllowance: (...args: any[]) => mockEnsureSellAllowance(...args),
  sellWithMinimumReturn: (...args: any[]) => mockSellWithMinimumReturn(...args),
}));

vi.mock('../../utils/pendingTrades', () => ({
  trackTokenTrade: (...args: any[]) => mockTrackTokenTrade(...args),
}));

vi.mock('../../libs/tokenTradeContract', () => ({
  setupContractInstance: (...args: any[]) => mockSetupContractInstance(...args),
  fetchUserTokenBalance: (...args: any[]) => mockFetchUserTokenBalance(...args),
  getTokenSymbolName: (...args: any[]) => mockGetTokenSymbolName(...args),
  getContractInstances: (...args: any[]) => mockGetContractInstances(...args),
}));

vi.mock('../useTokenTradeStore', () => ({
  useTokenTradeStore: () => mockUseTokenTradeStore(),
}));

vi.mock('../../../../hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    sdk: { id: 'sdk' },
    aeSdk: { address: 'ak_wallet', _accounts: { current: { ak_wallet: {} } } },
    staticAeSdk: { id: 'static-sdk', address: 'ak_wallet' },
    activeAccount: 'ak_wallet',
  }),
}));

vi.mock('../../../../config', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../../config')>();
  return {
    ...mod,
    CONFIG: {
      ...mod.CONFIG,
      MIDDLEWARE_URL: 'https://middleware.example',
    },
  };
});

function createStore(overrides: Record<string, unknown> = {}) {
  return {
    token: undefined,
    userBalance: '0',
    loadingAePrice: false,
    loadingTransaction: false,
    desiredSlippage: 0,
    isBuying: true,
    isAllowSelling: false,
    successTxData: undefined,
    tokenA: undefined,
    tokenB: undefined,
    tokenAFocused: false,
    nextPrice: Decimal.ZERO,
    slippage: 0.5,
    averageTokenPrice: Decimal.ZERO,
    priceImpactDiff: Decimal.ZERO,
    priceImpactPercent: Decimal.ZERO,
    estimatedNextTokenPriceImpactDifferenceFormattedPercentage: '0%',
    spendableAeBalance: Decimal.ZERO,
    isInsufficientBalance: false,
    switchTradeView: vi.fn(),
    resetFormData: vi.fn(),
    updateToken: vi.fn(),
    updateUserBalance: vi.fn(),
    updateTokenA: vi.fn(),
    updateTokenB: vi.fn(),
    updateTokenAFocused: vi.fn(),
    updateNextPrice: vi.fn(),
    updateSuccessTxData: vi.fn(),
    updateLoadingTransaction: vi.fn(),
    updateIsAllowSelling: vi.fn(),
    updateSlippage: vi.fn(),
    setDesiredSlippage: vi.fn(),
    ...overrides,
  };
}

describe('useTokenTrade', () => {
  const token = {
    address: 'ct_token',
    sale_address: 'ct_sale',
    symbol: 'MOON',
    total_supply: '1000',
    decimals: 18,
  } as any;

  let saleInstance: any;
  let store: ReturnType<typeof createStore>;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    saleInstance = {
      address: token.sale_address,
      buy: vi.fn(),
      createSellAllowance: vi.fn(),
      sellWithExistingAllowance: vi.fn(),
    };

    store = createStore();
    mockUseTokenTradeStore.mockReturnValue(store);
    mockGetContractInstances.mockReturnValue({
      tokenSaleInstance: saleInstance,
      bondingCurveInstance: null,
    });
    mockSetupContractInstance.mockResolvedValue({
      tokenSaleInstance: saleInstance,
      bondingCurveInstance: null,
    });
    mockFetchUserTokenBalance.mockResolvedValue('42');
    mockGetTokenSymbolName.mockResolvedValue('PROTO');
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TransactionNotificationProvider>{children}</TransactionNotificationProvider>
    </QueryClientProvider>
  );

  it('records successful buy transactions with derived amounts and refreshed balances', async () => {
    store = createStore({
      isBuying: true,
      tokenA: 3,
      tokenB: 25,
      slippage: 1,
    });
    mockUseTokenTradeStore.mockReturnValue(store);

    mockBuyWithBudget.mockResolvedValue({
      hash: 'th_buy',
      decodedEvents: [
        { name: 'Buy', args: ['3000000000000000000'] },
        { name: 'Mint', args: ['ignored', '1000000000000000000'], contract: { address: 'ct_protocol' } },
        { name: 'Mint', args: ['ignored', '25000000000000000000'], contract: { address: 'ct_token' } },
      ],
    });

    const { result } = renderHook(() => useTokenTrade({ token }), { wrapper });

    await act(async () => {
      await result.current.buy();
    });

    expect(mockBuyWithBudget).toHaveBeenCalledWith(saleInstance, 25, 3, 1);
    expect(mockFetchUserTokenBalance).toHaveBeenCalledWith(saleInstance, token, 'ak_wallet');

    const successArg = store.updateSuccessTxData.mock.calls[0][0];
    expect(successArg.isBuying).toBe(true);
    expect(successArg.symbol).toBe('MOON');
    expect(successArg.protocolSymbol).toBe('PROTO');
    expect(successArg.destAmount.toString()).toBe('25');
    expect(successArg.sourceAmount.toString()).toBe('3');
    expect(successArg.protocolReward.toString()).toBe('1');
    expect(successArg.userBalance.toString()).toBe('42');
    // Followed until the backend has it, so the token and holdings refetch then.
    expect(mockTrackTokenTrade).toHaveBeenCalledWith({
      account: 'ak_wallet', txHash: 'th_buy', saleAddress: token.sale_address, side: 'buy',
    });
  });

  it('creates allowance before selling and stores the resulting sell summary', async () => {
    store = createStore({
      isBuying: false,
      tokenA: 12,
      tokenB: 7,
      slippage: 0.75,
    });
    mockUseTokenTradeStore.mockReturnValue(store);

    mockEnsureSellAllowance.mockResolvedValue('12000000000000000000');
    mockSellWithMinimumReturn.mockResolvedValue({
      hash: 'th_sell',
      decodedEvents: [
        { name: 'Sell', args: ['7000000000000000000'] },
        { name: 'Burn', args: ['ignored', '12000000000000000000'] },
      ],
    });

    const { result } = renderHook(() => useTokenTrade({ token }), { wrapper });

    await act(async () => {
      await result.current.sell();
    });

    expect(mockEnsureSellAllowance).toHaveBeenCalledWith(saleInstance, 12, expect.any(Function));
    expect(mockSellWithMinimumReturn).toHaveBeenCalledWith(
      saleInstance,
      '12000000000000000000',
      7,
      0.75,
    );
    expect(store.updateIsAllowSelling).toHaveBeenNthCalledWith(1, true);
    expect(store.updateIsAllowSelling).toHaveBeenNthCalledWith(2, false);

    const successArg = store.updateSuccessTxData.mock.calls[0][0];
    expect(successArg.isBuying).toBe(false);
    expect(successArg.symbol).toBe('MOON');
    expect(successArg.destAmount.toString()).toBe('12');
    expect(successArg.sourceAmount.toString()).toBe('7');
    expect(successArg.userBalance.toString()).toBe('42');
    // Only the sell itself, not the allowance before it.
    expect(mockTrackTokenTrade).toHaveBeenCalledTimes(1);
    expect(mockTrackTokenTrade).toHaveBeenCalledWith({
      account: 'ak_wallet', txHash: 'th_sell', saleAddress: token.sale_address, side: 'sell',
    });
  });

  it('recomputes an AE-input quote when delayed supply arrives and clears unknown supply', async () => {
    store = createStore({ tokenA: 0.05, tokenAFocused: true });
    mockUseTokenTradeStore.mockReturnValue(store);
    const { rerender } = renderHook(({ supply }) => useTokenTrade({
      token: { ...token, total_supply: supply },
    }), { wrapper, initialProps: { supply: '0' as string | undefined } });
    await waitFor(() => expect(store.updateTokenB).toHaveBeenLastCalledWith(90238.7));
    rerender({ supply: '131396368992313000000000' });
    await waitFor(() => expect(store.updateTokenB).toHaveBeenLastCalledWith(31624.72));
    rerender({ supply: undefined });
    expect(store.updateTokenB).toHaveBeenLastCalledWith(undefined);
  });

  it('recomputes a token-input quote on supply changes without overwriting the entered tokens', async () => {
    store = createStore({ tokenB: 90238.7, tokenAFocused: false });
    mockUseTokenTradeStore.mockReturnValue(store);
    const { rerender } = renderHook(({ supply }) => useTokenTrade({ token: { ...token, total_supply: supply } }), {
      wrapper, initialProps: { supply: '0' },
    });
    await waitFor(() => expect(store.updateTokenA).toHaveBeenCalled());
    rerender({ supply: '131396368992313000000000' });
    expect(store.updateTokenA.mock.lastCall?.[0]).toBeCloseTo(0.169295357433, 12);
    expect(store.updateTokenB).not.toHaveBeenCalled();
  });

  it('retains a failed sell for retry and clears the allowance/loading states', async () => {
    store = createStore({ isBuying: false, tokenA: 10000, tokenB: 0.0225 });
    mockUseTokenTradeStore.mockReturnValue(store);
    mockEnsureSellAllowance.mockResolvedValue('10000000000000000000000');
    mockSellWithMinimumReturn.mockRejectedValue(new Error('Preparation failed'));
    const { result } = renderHook(() => useTokenTrade({ token }), { wrapper });
    await act(async () => { await result.current.placeTokenTradeOrder(token); });
    expect(result.current.errorMessage).toBe('Preparation failed');
    expect(store.resetFormData).not.toHaveBeenCalled();
    expect(store.updateIsAllowSelling).toHaveBeenLastCalledWith(false);
    expect(store.updateLoadingTransaction).toHaveBeenLastCalledWith(false);
    expect(store.updateSuccessTxData).not.toHaveBeenCalled();
  });

  it('ignores repeated submit while a trade is pending', async () => {
    store = createStore({ tokenA: 0.05, tokenB: 100 });
    mockUseTokenTradeStore.mockReturnValue(store);
    let finish!: (value: unknown) => void;
    mockBuyWithBudget.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { result } = renderHook(() => useTokenTrade({ token }), { wrapper });
    await act(async () => {
      const pending = result.current.placeTokenTradeOrder(token);
      await vi.waitFor(() => expect(mockBuyWithBudget).toHaveBeenCalledOnce());
      await result.current.placeTokenTradeOrder(token);
      expect(mockBuyWithBudget).toHaveBeenCalledOnce();
      finish({ hash: 'th_buy', decodedEvents: [] });
      await pending;
    });
    expect(store.resetFormData).toHaveBeenCalledOnce();
  });
});
