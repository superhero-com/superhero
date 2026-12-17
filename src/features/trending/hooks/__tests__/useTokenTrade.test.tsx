import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi, type Mock,
} from 'vitest';

import { Decimal } from '@/libs/decimal';
import { TransactionNotificationProvider } from '@/features/transaction-notification/transaction-notification.context';
import { useTokenTrade } from '../useTokenTrade';

const mockUseTokenTradeStore = vi.fn();
const mockSetupContractInstance = vi.fn();
const mockFetchUserTokenBalance = vi.fn();
const mockGetTokenSymbolName = vi.fn();
const mockTrackTokenTrade = vi.fn();
const walletSdk = { _accounts: { current: { ak_wallet: {} } } };
const staticSdk = { id: 'static-sdk' };
let aeSdkContext: {
  sdk: object; aeSdk: object; staticAeSdk: object; activeAccount: string;
};

vi.mock('../../utils/pendingTrades', () => ({
  trackTokenTrade: (...args: any[]) => mockTrackTokenTrade(...args),
}));

vi.mock('../../libs/tokenTradeContract', () => ({
  setupContractInstance: (...args: any[]) => mockSetupContractInstance(...args),
  fetchUserTokenBalance: (...args: any[]) => mockFetchUserTokenBalance(...args),
  getTokenSymbolName: (...args: any[]) => mockGetTokenSymbolName(...args),
}));

vi.mock('../useTokenTradeStore', () => ({
  useTokenTradeStore: () => mockUseTokenTradeStore(),
}));

vi.mock('../../../../hooks/useAeSdk', () => ({
  useAeSdk: () => aeSdkContext,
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

  type Sale = {
    aeSdk: object;
    address: string;
    buy: Mock;
    createSellAllowance: Mock;
    sellWithExistingAllowance: Mock;
  };
  let sales: Sale[];
  let store: ReturnType<typeof createStore>;
  let queryClient: QueryClient;

  /** The sale bctsl-sdk hands out, bound like the real one to its SDK and address. */
  function saleFor(sdk: object, saleAddress: string = token.sale_address) {
    let sale = sales.find((s) => s.aeSdk === sdk && s.address === saleAddress);
    if (!sale) {
      sale = {
        aeSdk: sdk,
        address: saleAddress,
        buy: vi.fn().mockResolvedValue({ decodedEvents: [] }),
        createSellAllowance: vi.fn(),
        sellWithExistingAllowance: vi.fn(),
      };
      sales.push(sale);
    }
    return sale;
  }

  beforeEach(() => {
    vi.clearAllMocks();

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    sales = [];
    aeSdkContext = {
      sdk: walletSdk, aeSdk: walletSdk, staticAeSdk: staticSdk, activeAccount: 'ak_wallet',
    };
    store = createStore();
    mockUseTokenTradeStore.mockReturnValue(store);
    mockSetupContractInstance.mockImplementation(
      async (sdk: object, saleToken: typeof token) => saleFor(sdk, saleToken.sale_address),
    );
    mockFetchUserTokenBalance.mockResolvedValue('42');
    mockGetTokenSymbolName.mockResolvedValue('PROTO');
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TransactionNotificationProvider>{children}</TransactionNotificationProvider>
    </QueryClientProvider>
  );

  /** Renders the hook and waits until it has loaded the sale bound to `sdk`. */
  async function renderWithSaleFor(sdk: object) {
    const hook = renderHook(() => useTokenTrade({ token }), { wrapper });
    await waitFor(() => expect(mockFetchUserTokenBalance).toHaveBeenCalledWith(saleFor(sdk), token, 'ak_wallet'));
    mockFetchUserTokenBalance.mockClear();
    return hook;
  }

  it('records successful buy transactions with derived amounts and refreshed balances', async () => {
    store = createStore({
      isBuying: true,
      tokenB: 25,
      slippage: 1,
    });
    mockUseTokenTradeStore.mockReturnValue(store);

    const sale = saleFor(walletSdk);
    sale.buy.mockResolvedValue({
      hash: 'th_buy',
      decodedEvents: [
        { name: 'Buy', args: ['3000000000000000000'] },
        { name: 'Mint', args: ['ignored', '1000000000000000000'], contract: { address: 'ct_protocol' } },
        { name: 'Mint', args: ['ignored', '25000000000000000000'], contract: { address: 'ct_token' } },
      ],
    });

    const { result } = await renderWithSaleFor(walletSdk);

    await act(async () => {
      await result.current.placeTokenTradeOrder(token);
    });

    expect(mockSetupContractInstance).toHaveBeenCalledOnce();
    expect(sale.buy).toHaveBeenCalledWith(25, undefined, 1);
    expect(mockFetchUserTokenBalance).toHaveBeenCalledWith(sale, token, 'ak_wallet');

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

  it.each([
    [
      'a deep-link account signs with the sale loaded for it',
      { sdk: staticSdk, aeSdk: { _accounts: { current: {} } } }, token, staticSdk, 1,
    ],
    [
      'a wallet the app does not see as connected yet gets its own sale',
      { sdk: staticSdk }, token, walletSdk, 2,
    ],
    [
      'another token gets its own sale',
      {}, { ...token, sale_address: 'ct_other_sale' }, walletSdk, 2,
    ],
  ] as const)('%s', async (_, sdks, tradedToken, signer, setups) => {
    aeSdkContext = { ...aeSdkContext, ...sdks };
    mockUseTokenTradeStore.mockReturnValue(createStore({ tokenB: 25 }));

    const { result } = await renderWithSaleFor(aeSdkContext.sdk);

    await act(async () => {
      await result.current.placeTokenTradeOrder(tradedToken);
    });

    expect(saleFor(signer, tradedToken.sale_address).buy).toHaveBeenCalledOnce();
    expect(mockSetupContractInstance).toHaveBeenCalledTimes(setups);
  });

  it('builds the sale for the wallet as soon as the app sees it connect, before any trade', async () => {
    aeSdkContext = { ...aeSdkContext, sdk: staticSdk };
    const { rerender } = await renderWithSaleFor(staticSdk);

    aeSdkContext = { ...aeSdkContext, sdk: walletSdk };
    rerender();

    await waitFor(() => {
      expect(mockSetupContractInstance).toHaveBeenLastCalledWith(walletSdk, token);
    });
  });

  it('keeps the visible balance when another sale settles after navigation', async () => {
    const next = { ...token, address: 'ct_next_token', sale_address: 'ct_next_sale' };
    mockUseTokenTradeStore.mockReturnValue({ ...store, tokenB: 25 });
    mockFetchUserTokenBalance.mockResolvedValueOnce('0').mockResolvedValueOnce('7')
      .mockResolvedValueOnce('25');
    let confirm!: () => void;
    const sale = saleFor(walletSdk);
    sale.buy.mockImplementationOnce(() => new Promise((resolve) => {
      confirm = () => resolve({ hash: 'th_first', decodedEvents: [] });
    }));
    const { result, rerender } = renderHook(
      (current) => useTokenTrade({ token: current }),
      { initialProps: token, wrapper },
    );
    await waitFor(() => expect(store.updateUserBalance).toHaveBeenCalledWith('0'));

    let order!: Promise<void>;
    act(() => { order = result.current.placeTokenTradeOrder(token); });
    await waitFor(() => expect(sale.buy).toHaveBeenCalledOnce());
    rerender(next);
    await waitFor(() => expect(store.updateUserBalance).toHaveBeenLastCalledWith('7'));

    await act(async () => {
      confirm();
      await order;
    });
    expect(store.updateUserBalance).toHaveBeenLastCalledWith('7');
    expect(queryClient.getQueryData([
      'tokenTrade', 'userBalance', token.sale_address, 'ak_wallet',
    ])).toBe('25');
    expect(mockTrackTokenTrade).toHaveBeenCalledWith(expect.objectContaining({
      saleAddress: token.sale_address,
    }));
  });

  it('creates allowance before selling and stores the resulting sell summary', async () => {
    store = createStore({
      isBuying: false,
      tokenA: 12,
      slippage: 0.75,
    });
    mockUseTokenTradeStore.mockReturnValue(store);

    const sale = saleFor(walletSdk);
    sale.createSellAllowance.mockResolvedValue('12000000000000000000');
    sale.sellWithExistingAllowance.mockResolvedValue({
      hash: 'th_sell',
      decodedEvents: [
        { name: 'Sell', args: ['7000000000000000000'] },
        { name: 'Burn', args: ['ignored', '12000000000000000000'] },
      ],
    });

    const { result } = await renderWithSaleFor(walletSdk);

    await act(async () => {
      await result.current.placeTokenTradeOrder(token);
    });

    expect(mockSetupContractInstance).toHaveBeenCalledOnce();
    expect(mockFetchUserTokenBalance).toHaveBeenCalledOnce();
    expect(sale.createSellAllowance).toHaveBeenCalledWith('12');
    expect(sale.sellWithExistingAllowance).toHaveBeenCalledWith(
      '12000000000000000000',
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
});
