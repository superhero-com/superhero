import type { ReactNode } from 'react';
import { createStore, Provider } from 'jotai';
import { renderHook, waitFor, act } from '@testing-library/react';
import { recentActivitiesAtom } from '@/atoms/dexAtoms';
import { balanceAtom, walletInfoAtom } from '@/atoms/walletAtoms';
import { liquidityPositionsAtom } from '@/features/dex/atoms/positionsAtoms';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { useWalletConnect } from '../useWalletConnect';

const walletConnectMocks = vi.hoisted(() => {
  let currentLocation: { search: string; pathname?: string; hash?: string } = { search: '' };
  let activeAccount: string | undefined;
  let accounts: string[] = [];
  let sdkInitialized = true;
  let latestWalletHandler: ((payload: any) => void) | undefined;

  const mockNavigate = vi.fn((to: any) => {
    if (to && typeof to === 'object' && 'search' in to) {
      currentLocation = { ...currentLocation, search: String(to.search ?? '') };
    }
  });
  const mockValidateHash = vi.fn();
  const mockAddStaticAccount = vi.fn();
  const mockConnectToWallet = vi.fn();
  const mockDisconnectWallet = vi.fn();
  const mockScanForAccounts = vi.fn();
  const mockSetActiveAccount = vi.fn();
  const mockSetAccounts = vi.fn();
  const mockSubscribeAddress = vi.fn();
  const mockStopScan = vi.fn();
  const createdConnections: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];

  class MockBrowserWindowMessageConnection {
    disconnect = vi.fn();

    constructor() {
      createdConnections.push(this);
    }
  }

  const walletDetectorMock = vi.fn((_connection: unknown, handler: (payload: any) => void) => {
    latestWalletHandler = handler;
    return mockStopScan;
  });

  return {
    createdConnections,
    getActiveAccount: () => activeAccount,
    getLocation: () => currentLocation,
    getLatestWalletHandler: () => latestWalletHandler,
    mockAddStaticAccount,
    mockConnectToWallet,
    mockDisconnectWallet,
    mockNavigate,
    mockScanForAccounts,
    mockSetActiveAccount,
    mockSetAccounts,
    mockStopScan,
    mockSubscribeAddress,
    mockValidateHash,
    MockBrowserWindowMessageConnection,
    resetState: () => {
      currentLocation = { search: '' };
      activeAccount = undefined;
      accounts = [];
      sdkInitialized = true;
      latestWalletHandler = undefined;
      createdConnections.length = 0;
    },
    setSdkInitialized: (value: boolean) => {
      sdkInitialized = value;
    },
    getSdkInitialized: () => sdkInitialized,
    setActiveAccountValue: (value?: string) => {
      activeAccount = value;
    },
    setAccountsValue: (value: string[]) => {
      accounts = value;
    },
    getAccounts: () => accounts,
    setReceiveCallback: () => {
      currentLocation = { search: '?address=ak_test&networkId=ae_mainnet', pathname: '/get-ae', hash: '#receive-ae' };
    },
    setLocationSearch: (search: string) => {
      currentLocation = { search };
    },
    walletDetectorMock,
  };
});

vi.mock('@aeternity/aepp-sdk', () => ({
  BrowserWindowMessageConnection: walletConnectMocks.MockBrowserWindowMessageConnection,
  walletDetector: (connection: unknown, handler: (payload: any) => void) => (
    walletConnectMocks.walletDetectorMock(connection, handler)
  ),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<any>('react-router-dom');
  return {
    ...actual,
    useLocation: () => walletConnectMocks.getLocation(),
    useNavigate: () => walletConnectMocks.mockNavigate,
  };
});

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    aeSdk: {
      connectToWallet: (...args: any[]) => walletConnectMocks.mockConnectToWallet(...args),
      disconnectWallet: (...args: any[]) => walletConnectMocks.mockDisconnectWallet(...args),
      subscribeAddress: (...args: any[]) => walletConnectMocks.mockSubscribeAddress(...args),
      _accounts: { current: {} },
    },
    scanForAccounts: (...args: any[]) => walletConnectMocks.mockScanForAccounts(...args),
    addStaticAccount: (...args: any[]) => walletConnectMocks.mockAddStaticAccount(...args),
    setActiveAccount: (...args: any[]) => walletConnectMocks.mockSetActiveAccount(...args),
    setAccounts: (...args: any[]) => walletConnectMocks.mockSetAccounts(...args),
    activeAccount: walletConnectMocks.getActiveAccount(),
    accounts: walletConnectMocks.getAccounts(),
    sdkInitialized: walletConnectMocks.getSdkInitialized(),
  }),
}));

vi.mock('../../utils/url', () => ({ openDeepLink: vi.fn() }));

vi.mock('../../utils/address', () => ({
  validateHash: (...args: any[]) => walletConnectMocks.mockValidateHash(...args),
}));

describe('useWalletConnect', () => {
  const wrapper = ({ children }: { children: ReactNode }) => <Provider>{children}</Provider>;

  beforeEach(() => {
    walletConnectMocks.resetState();
    vi.clearAllMocks();
    localStorage.clear();
    walletConnectMocks.mockValidateHash.mockReturnValue({ valid: true });
    walletConnectMocks.mockAddStaticAccount.mockResolvedValue(undefined);
    walletConnectMocks.mockConnectToWallet.mockResolvedValue({ name: 'wallet' });
    walletConnectMocks.mockDisconnectWallet.mockResolvedValue(undefined);
    walletConnectMocks.mockScanForAccounts.mockResolvedValue(undefined);
    walletConnectMocks.mockSubscribeAddress.mockResolvedValue(undefined);
  });

  it('places address parameters before the receive tab and preserves it on return', async () => {
    const { openDeepLink } = await import('../../utils/url');
    const initial = window.location.href;
    try {
      window.history.replaceState({}, '', '/get-ae?extra=private#receive-ae');
      const { result, rerender } = renderHook(() => useWalletConnect());
      await result.current.deepLinkWalletConnect();
      const base = `${window.location.origin}/get-ae`;
      expect(openDeepLink).toHaveBeenCalledWith({
        type: 'address',
        'x-success': `${base}?address={address}&networkId={networkId}#receive-ae`,
        'x-cancel': `${base}#receive-ae`,
      });
      walletConnectMocks.setReceiveCallback();
      rerender();
      await waitFor(() => expect(walletConnectMocks.mockNavigate).toHaveBeenCalledWith({
        search: '', hash: '#receive-ae',
      }));
    } finally {
      window.history.replaceState({}, '', initial);
    }
  });

  it('does not wipe per-account balance cache before sdkInitialized; clears once ready with no session', async () => {
    walletConnectMocks.setSdkInitialized(false);

    const store = createStore();
    store.set(balanceAtom, { ak_persist: 42 });

    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const { rerender } = renderHook(() => useWalletConnect(), { wrapper: storeWrapper });

    expect(store.get(balanceAtom)).toEqual({ ak_persist: 42 });

    walletConnectMocks.setSdkInitialized(true);
    rerender();

    await waitFor(() => {
      expect(store.get(balanceAtom)).toEqual({});
    });
  });

  it('does not wipe caches while a persisted wallet session may reconnect', async () => {
    const store = createStore();
    store.set(balanceAtom, { ak_persist: 42 });
    store.set(walletInfoAtom, { name: 'wallet' } as any);

    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    renderHook(() => useWalletConnect(), { wrapper: storeWrapper });

    await waitFor(() => {
      expect(store.get(balanceAtom)).toEqual({ ak_persist: 42 });
    });
  });

  it('prunes per-account caches to restored sdk accounts', async () => {
    walletConnectMocks.setAccountsValue(['ak_keep']);
    walletConnectMocks.setActiveAccountValue('ak_active');

    const store = createStore();
    store.set(balanceAtom, { ak_keep: 1, ak_active: 2, ak_drop: 3 });
    store.set(recentActivitiesAtom, {
      ak_keep: [{ account: 'ak_keep', hash: 'th_keep' } as any],
      ak_drop: [{ account: 'ak_drop', hash: 'th_drop' } as any],
    });
    store.set(liquidityPositionsAtom, {
      ak_active: [{ balance: '1' } as any],
      ak_drop: [{ balance: '2' } as any],
    });

    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    renderHook(() => useWalletConnect(), { wrapper: storeWrapper });

    await waitFor(() => {
      expect(store.get(balanceAtom)).toEqual({ ak_keep: 1, ak_active: 2 });
      expect(store.get(recentActivitiesAtom)).toEqual({
        ak_keep: [{ account: 'ak_keep', hash: 'th_keep' }],
      });
      expect(store.get(liquidityPositionsAtom)).toEqual({
        ak_active: [{ balance: '1' }],
      });
    });
  });

  it('consumes the address query only once after restoring a valid static account', async () => {
    walletConnectMocks.setLocationSearch('?address=ak_valid');
    const { rerender } = renderHook(() => useWalletConnect(), { wrapper });

    await waitFor(() => {
      expect(walletConnectMocks.mockAddStaticAccount).toHaveBeenCalledWith('ak_valid');
    });

    expect(walletConnectMocks.mockNavigate).toHaveBeenCalledWith({ search: '' });
    walletConnectMocks.setActiveAccountValue('ak_valid');
    rerender();

    await waitFor(() => {
      expect(walletConnectMocks.getLocation().search).toBe('');
    });
    expect(walletConnectMocks.mockAddStaticAccount).toHaveBeenCalledTimes(1);
  });

  it('clears invalid address queries without trying to restore them', async () => {
    walletConnectMocks.setLocationSearch('?address=not_an_account');
    walletConnectMocks.mockValidateHash.mockReturnValueOnce({ valid: false });

    renderHook(() => useWalletConnect(), { wrapper });

    await waitFor(() => {
      expect(walletConnectMocks.mockNavigate).toHaveBeenCalledWith({ search: '' });
    });
    expect(walletConnectMocks.mockAddStaticAccount).not.toHaveBeenCalled();
  });

  it('reuses the in-flight wallet scan promise for concurrent callers', async () => {
    const { result } = renderHook(() => useWalletConnect(), { wrapper });
    const wallet = {
      info: { id: 'wallet-id', type: 'extension', origin: 'https://wallet.example' },
      getConnection: () => ({}) as any,
    };

    const firstScan = result.current.scanForWallets();
    const secondScan = result.current.scanForWallets();

    expect(walletConnectMocks.walletDetectorMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      walletConnectMocks.getLatestWalletHandler()?.({
        newWallet: wallet,
        wallets: { wallet },
      });
      await expect(firstScan).resolves.toBe(wallet);
      await expect(secondScan).resolves.toBe(wallet);
    });

    expect(walletConnectMocks.walletDetectorMock).toHaveBeenCalledTimes(1);
  });

  it('disconnects pending wallet scans and clears persisted session state', async () => {
    const { result } = renderHook(() => useWalletConnect(), { wrapper });

    localStorage.setItem('account:activeAccount', 'ak_saved');
    localStorage.setItem('wallet:walletInfo', '{"name":"wallet"}');
    localStorage.setItem('wallet:balance', '{"ak_old":1,"ak_other":2}');
    localStorage.setItem('dex:recentActivities', '{"ak_old":[]}');
    localStorage.setItem('liquidityPositions', '{"ak_old":[]}');

    const pendingScan = result.current.scanForWallets();
    const pendingConnection = walletConnectMocks.createdConnections[0];

    await act(async () => {
      await result.current.disconnectWallet();
    });

    expect(localStorage.getItem('account:activeAccount')).toBeNull();
    expect([null, 'undefined']).toContain(localStorage.getItem('wallet:walletInfo'));
    expect(localStorage.getItem('wallet:balance')).toBe('{}');
    expect(localStorage.getItem('dex:recentActivities')).toBe('{}');
    expect(localStorage.getItem('liquidityPositions')).toBe('{}');
    expect(walletConnectMocks.mockStopScan).toHaveBeenCalledTimes(1);
    expect(pendingConnection.disconnect).toHaveBeenCalledTimes(1);
    expect(walletConnectMocks.mockDisconnectWallet).toHaveBeenCalledTimes(1);
    expect(walletConnectMocks.mockSetActiveAccount).toHaveBeenCalledWith(undefined);
    expect(walletConnectMocks.mockSetAccounts).toHaveBeenCalledWith([]);

    walletConnectMocks.getLatestWalletHandler()?.({ newWallet: undefined, wallets: {} });
    await expect(pendingScan).resolves.toBeUndefined();
  });

  it('attemptReconnection silently re-establishes a persisted extension session', async () => {
    walletConnectMocks.setActiveAccountValue('ak_saved');
    walletConnectMocks.mockScanForAccounts.mockResolvedValue('ak_saved');

    const store = createStore();
    store.set(walletInfoAtom, { name: 'wallet' } as any);
    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const { result } = renderHook(() => useWalletConnect(), { wrapper: storeWrapper });
    const wallet = {
      info: { id: 'wallet-id', type: 'extension', origin: 'https://wallet.example' },
      getConnection: () => ({ connection: true }) as any,
    };

    await act(async () => {
      const reconnection = result.current.attemptReconnection();
      walletConnectMocks.getLatestWalletHandler()?.({ newWallet: wallet, wallets: { wallet } });
      await reconnection;
    });

    expect(walletConnectMocks.mockConnectToWallet).toHaveBeenCalledWith({ connection: true });
    expect(walletConnectMocks.mockSubscribeAddress).toHaveBeenCalledWith('subscribe', 'connected');
    expect(result.current.walletConnected).toBe(true);
    // Silent reconnection must not clear the restored session at any point.
    expect(walletConnectMocks.mockSetActiveAccount).not.toHaveBeenCalledWith(undefined);
    expect(walletConnectMocks.mockSetAccounts).not.toHaveBeenCalledWith([]);
  });

  it('attemptReconnection keeps the restored static session when no wallet is detected', async () => {
    walletConnectMocks.setActiveAccountValue('ak_saved');

    const store = createStore();
    store.set(walletInfoAtom, { name: 'wallet' } as any);
    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const { result } = renderHook(() => useWalletConnect(), { wrapper: storeWrapper });

    await act(async () => {
      const reconnection = result.current.attemptReconnection();
      walletConnectMocks.getLatestWalletHandler()?.({ newWallet: undefined, wallets: {} });
      await reconnection;
    });

    expect(walletConnectMocks.mockConnectToWallet).not.toHaveBeenCalled();
    expect(result.current.walletConnected).toBe(false);
    expect(walletConnectMocks.mockSetActiveAccount).not.toHaveBeenCalledWith(undefined);
    expect(store.get(walletInfoAtom)).toEqual({ name: 'wallet' });
  });

  it('attemptReconnection stays retryable until persisted wallet state is present', async () => {
    walletConnectMocks.setActiveAccountValue('ak_saved');

    const store = createStore();
    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const { result, rerender } = renderHook(() => useWalletConnect(), { wrapper: storeWrapper });

    // No persisted walletInfo yet (e.g. storage not hydrated) — must not attempt.
    await act(async () => {
      await result.current.attemptReconnection();
    });
    expect(walletConnectMocks.walletDetectorMock).not.toHaveBeenCalled();

    // Once walletInfo appears, a later call must still be able to reconnect.
    act(() => {
      store.set(walletInfoAtom, { name: 'wallet' } as any);
    });
    rerender();

    const wallet = {
      info: { id: 'wallet-id', type: 'extension', origin: 'https://wallet.example' },
      getConnection: () => ({ connection: true }) as any,
    };
    walletConnectMocks.mockScanForAccounts.mockResolvedValue('ak_saved');

    await act(async () => {
      const reconnection = result.current.attemptReconnection();
      walletConnectMocks.getLatestWalletHandler()?.({ newWallet: wallet, wallets: { wallet } });
      await reconnection;
    });

    expect(walletConnectMocks.mockConnectToWallet).toHaveBeenCalledTimes(1);
  });

  it('preserves a valid persisted session when a reconnect prompt is cancelled', async () => {
    walletConnectMocks.setActiveAccountValue('ak_saved');
    localStorage.setItem('account:activeAccount', 'ak_saved');
    walletConnectMocks.mockConnectToWallet.mockRejectedValueOnce(new Error('prompt dismissed'));

    const store = createStore();
    store.set(walletInfoAtom, { name: 'wallet' } as any);
    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const { result } = renderHook(() => useWalletConnect(), { wrapper: storeWrapper });
    const wallet = {
      info: { id: 'wallet-id', type: 'extension', origin: 'https://wallet.example' },
      getConnection: () => ({ connection: true }) as any,
    };

    let res: string | null = 'sentinel';
    await act(async () => {
      const pending = result.current.connectWallet();
      walletConnectMocks.getLatestWalletHandler()?.({ newWallet: wallet, wallets: { wallet } });
      res = await pending;
    });

    expect(res).toBeNull();
    // The session the user never chose to leave must survive a cancelled prompt.
    expect(walletConnectMocks.mockSetActiveAccount).not.toHaveBeenCalledWith(undefined);
    expect(walletConnectMocks.mockSetAccounts).not.toHaveBeenCalledWith([]);
    expect(localStorage.getItem('account:activeAccount')).toBe('ak_saved');
    expect(store.get(walletInfoAtom)).toEqual({ name: 'wallet' });
  });

  it('reconnects a persisted session through connectWallet without clearing it', async () => {
    walletConnectMocks.setActiveAccountValue('ak_saved');
    walletConnectMocks.mockScanForAccounts.mockResolvedValue('ak_saved');

    const store = createStore();
    store.set(walletInfoAtom, { name: 'wallet' } as any);
    const storeWrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );

    const { result } = renderHook(() => useWalletConnect(), { wrapper: storeWrapper });
    const wallet = {
      info: { id: 'wallet-id', type: 'extension', origin: 'https://wallet.example' },
      getConnection: () => ({ connection: true }) as any,
    };

    let res: string | null = null;
    await act(async () => {
      const pending = result.current.connectWallet();
      walletConnectMocks.getLatestWalletHandler()?.({ newWallet: wallet, wallets: { wallet } });
      res = await pending;
    });

    expect(res).toBe('ak_saved');
    expect(result.current.walletConnected).toBe(true);
    expect(walletConnectMocks.mockConnectToWallet).toHaveBeenCalledWith({ connection: true });
    expect(walletConnectMocks.mockSetActiveAccount).not.toHaveBeenCalledWith(undefined);
  });

  it('still opens the web wallet for a first-time guest without an extension', async () => {
    const { openDeepLink } = await import('../../utils/url');
    const { result } = renderHook(() => useWalletConnect(), { wrapper });
    vi.useFakeTimers();
    try {
      await act(async () => {
        const pending = result.current.connectWallet();
        await vi.advanceTimersByTimeAsync(4001);
        await pending;
      });
      expect(openDeepLink).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('opens one fresh extension session on a deliberate retry after declining subscription', async () => {
    const { openDeepLink } = await import('../../utils/url');
    const { result } = renderHook(() => useWalletConnect(), { wrapper });
    const wallet = { info: { type: 'extension' }, getConnection: vi.fn(() => ({})) };
    walletConnectMocks.mockSubscribeAddress.mockRejectedValueOnce(new Error('Operation rejected by user'));
    walletConnectMocks.mockScanForAccounts.mockResolvedValue('ak_retry');
    vi.useFakeTimers();
    try {
      const connect = async () => {
        const pending = result.current.connectWallet();
        await vi.advanceTimersByTimeAsync(0);
        walletConnectMocks.getLatestWalletHandler()?.({ newWallet: wallet, wallets: { wallet } });
        return pending;
      };
      await act(async () => { expect(await connect()).toBeNull(); });
      expect(wallet.getConnection).toHaveBeenCalledOnce();
      expect(walletConnectMocks.mockScanForAccounts).not.toHaveBeenCalled();
      await act(async () => { expect(await connect()).toBe('ak_retry'); });
      expect(wallet.getConnection).toHaveBeenCalledTimes(2);
      expect(walletConnectMocks.mockSubscribeAddress).toHaveBeenCalledTimes(2);
      expect(openDeepLink).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('requires an explicit web fallback after a rejected extension subscription, even from another button', async () => {
    const { openDeepLink } = await import('../../utils/url');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { result } = renderHook(() => [useWalletConnect(), useWalletConnect()], { wrapper });
    const wallet = { info: { type: 'extension' }, getConnection: () => ({}) };
    walletConnectMocks.mockSubscribeAddress.mockRejectedValueOnce(new Error('Rejected by user'));
    vi.useFakeTimers();
    try {
      await act(async () => {
        const pending = result.current[0].connectWalletForAction();
        await vi.advanceTimersByTimeAsync(0);
        walletConnectMocks.getLatestWalletHandler()?.({ newWallet: wallet, wallets: { wallet } });
        await expect(pending).rejects.toThrow('Rejected by user');
      });
      const retry = async () => {
        const pending = result.current[1].connectWallet();
        await vi.advanceTimersByTimeAsync(4001);
        await pending;
      };
      await act(retry);
      expect(confirm).toHaveBeenCalledOnce();
      expect(openDeepLink).not.toHaveBeenCalled();
      confirm.mockReturnValue(true);
      await act(retry);
      expect(openDeepLink).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); confirm.mockRestore(); }
  });

  it('explicit connect with no persisted session still tears down on a cancelled prompt', async () => {
    // No active account and no walletInfo -> cold connect path, not a reconnect.
    localStorage.setItem('account:activeAccount', 'ak_stale');
    walletConnectMocks.mockConnectToWallet.mockRejectedValueOnce(new Error('cancelled'));

    const { result } = renderHook(() => useWalletConnect(), { wrapper });
    const wallet = {
      info: { id: 'wallet-id', type: 'extension', origin: 'https://wallet.example' },
      getConnection: () => ({ connection: true }) as any,
    };

    let res: string | null = 'sentinel';
    await act(async () => {
      const pending = result.current.connectWallet();
      // Cold connect awaits an up-front SDK disconnect before scanning; flush it.
      for (let i = 0; i < 10 && !walletConnectMocks.getLatestWalletHandler(); i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
      }
      walletConnectMocks.getLatestWalletHandler()?.({ newWallet: wallet, wallets: { wallet } });
      res = await pending;
    });

    expect(res).toBeNull();
    // The reconnect short-circuit must not swallow an explicit connect's reset.
    expect(walletConnectMocks.mockSetActiveAccount).toHaveBeenCalledWith(undefined);
    expect(walletConnectMocks.mockSetAccounts).toHaveBeenCalledWith([]);
    // A failed cold connect still hard-clears any stale persisted session.
    expect(localStorage.getItem('account:activeAccount')).toBeNull();
  });
});
