import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { balanceAtom } from '@/atoms/walletAtoms';
import { TransactionNotificationProvider } from '@/features/transaction-notification';
import type { executeSubmittedTrade } from '../../libs/executeTokenTrade';
import { useTokenTrade } from '../useTokenTrade';

const ACCOUNT = 'ak_wallet';
const token = {
  address: 'ct_token',
  sale_address: 'ct_sale',
  name: 'Moon',
  symbol: 'MOON',
  total_supply: '1.49601664536604485348360192e+26',
  decimals: 18,
} as unknown as TokenDto;
const mocks = vi.hoisted(() => ({
  setupContract: vi.fn(),
  setupSigning: vi.fn(),
  fetchBalance: vi.fn(),
  fetchSupply: vi.fn(),
  execute: vi.fn<typeof executeSubmittedTrade>(),
}));

const walletSdk = {
  address: ACCOUNT,
  _accounts: { current: { [ACCOUNT]: {} } as Record<string, object> },
  api: {},
  getBalance: async () => '100000000000000000000',
};
const staticSdk = { ...walletSdk, _accounts: { current: {} } };
let context: {
  sdk: typeof walletSdk;
  aeSdk: typeof walletSdk;
  staticAeSdk: typeof walletSdk;
  activeAccount: string;
};

vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => context }));
vi.mock('../../libs/tokenTradeContract', () => ({
  setupContractInstance: mocks.setupContract,
  setupSigningSale: mocks.setupSigning,
  fetchUserTokenBalance: mocks.fetchBalance,
  fetchTokenSupply: mocks.fetchSupply,
}));
vi.mock('../../libs/executeTokenTrade', () => ({ executeSubmittedTrade: mocks.execute }));

describe('useTokenTrade', () => {
  let client: QueryClient;
  let store: ReturnType<typeof createStore>;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <Provider store={store}>
        <TransactionNotificationProvider>{children}</TransactionNotificationProvider>
      </Provider>
    </QueryClientProvider>
  );

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    store = createStore();
    store.set(activeAccountAtom, ACCOUNT);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    context = {
      sdk: walletSdk, aeSdk: walletSdk, staticAeSdk: staticSdk, activeAccount: ACCOUNT,
    };
    mocks.setupContract.mockImplementation(async (sdk, market) => ({
      sdk, address: market.sale_address,
    }));
    mocks.setupSigning.mockImplementation(async (sdk, address, cached) => (
      cached?.sdk === sdk && cached.address === address ? cached : { sdk, address }
    ));
    mocks.fetchBalance.mockImplementation(async () => '42');
    mocks.fetchSupply.mockImplementation(async () => '149601664536604485348360192');
    mocks.execute.mockResolvedValue(undefined);
  });

  it.each([
    ['a connected wallet', walletSdk, walletSdk, walletSdk],
    ['a deep-link account', staticSdk, staticSdk, staticSdk],
    ['a wallet SDK connected before the app state updates', staticSdk, walletSdk, walletSdk],
  ] as const)('uses the selected signer for %s', async (_, readSdk, aeSdk, signingSdk) => {
    context = { ...context, sdk: readSdk, aeSdk };
    const { result } = renderHook(() => useTokenTrade({ token }), { wrapper });
    act(() => result.current.setTokenAmount('25', false));
    await waitFor(() => expect(result.current.canSubmit).toBe(true));

    await act(async () => { await result.current.placeTokenTradeOrder(); });

    expect(mocks.setupContract).toHaveBeenCalledExactlyOnceWith(readSdk, token, ACCOUNT);
    expect(mocks.setupSigning).toHaveBeenCalledExactlyOnceWith(signingSdk, token.sale_address, {
      sdk: readSdk, address: token.sale_address,
    });
    expect(mocks.execute).toHaveBeenCalledWith(
      { sdk: signingSdk, address: token.sale_address },
      expect.objectContaining({
        account: ACCOUNT, saleAddress: token.sale_address, tokenAmount: 25000000000000000000n,
      }),
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
      expect.any(AbortSignal),
    );
  });

  it('loads the wallet SDK sale when the connection becomes active', async () => {
    context = { ...context, sdk: staticSdk };
    const { rerender } = renderHook(() => useTokenTrade({ token }), { wrapper });
    await waitFor(() => (
      expect(mocks.setupContract).toHaveBeenCalledWith(staticSdk, token, ACCOUNT)
    ));

    context = { ...context, sdk: walletSdk };
    rerender();

    await waitFor(() => (
      expect(mocks.setupContract).toHaveBeenLastCalledWith(walletSdk, token, ACCOUNT)
    ));
  });

  it('reads the AE balance again when the wallet balance changes', async () => {
    const getBalance = vi.fn(async () => '0');
    const sdk = { ...walletSdk, getBalance };
    context = { ...context, sdk, aeSdk: sdk };
    const { result } = renderHook(() => useTokenTrade({ token }), { wrapper });
    act(() => result.current.setTokenAmount('25', false));
    await waitFor(() => expect(result.current.isInsufficientBalance).toBe(true));
    expect(result.current.canSubmit).toBe(false);
    expect(getBalance).toHaveBeenCalledOnce();

    getBalance.mockResolvedValue('100000000000000000000');
    act(() => store.set(balanceAtom, { [ACCOUNT]: '100000000000000000000' }));

    await waitFor(() => expect(result.current.canSubmit).toBe(true));
    expect(getBalance).toHaveBeenCalledTimes(2);
  });
});
