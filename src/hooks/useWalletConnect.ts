/* eslint-disable no-use-before-define */
import {
  BrowserWindowMessageConnection,
  walletDetector,
} from '@aeternity/aepp-sdk';
import {
  atom, useAtom, useSetAtom, useStore,
} from 'jotai';
import {
  useCallback,
  useEffect, useRef,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  CURRENT_NETWORK,
  IS_IN_APP_BROWSER,
  IS_IN_WALLET,
  IS_MOBILE,
  IS_SAFARI,
} from '../utils/constants';
import { useAeSdk } from './useAeSdk';
import { openDeepLink } from '../utils/url';
import { validateHash } from '../utils/address';
import type { Wallet, Wallets } from '../utils/types';
import { activeAccountAtom } from '../atoms/accountAtoms';
import { recentActivitiesAtom } from '../atoms/dexAtoms';
import {
  aex9BalancesAtom,
  balanceAtom,
  walletInfoAtom,
  walletConnectedAtom,
  connectingWalletAtom,
  scanningForAccountsAtom,
  reconnectWalletAtom,
  walletNotFoundAtom,
  externalAccountsAtom,
  type ExternalAccount,
  type ExternalSwitch,
} from '../atoms/walletAtoms';
import { liquidityPositionsAtom } from '../features/dex/atoms/positionsAtoms';
import i18n from '../i18n';

/**
 * Detection window for silent reconnection after a page refresh. The extension
 * content script re-announces itself every few seconds, but its injection can
 * lag behind app boot, so this is deliberately more patient than the
 * user-initiated connect flow.
 */
const RECONNECT_WALLET_DETECTION_TIMEOUT_MS = 15_000;

/** The user may have to unlock the wallet before its connect prompt. */
const RECONNECT_PROMPT_LIMIT_MS = 60_000;

/** Set while the wallet app is asked for another account: its answer may replace the active one. */
const ADD_REQUEST = 'wallet:addRequest';
const ADD_REQUEST_LIMIT_MS = 10 * 60_000;
function takeAddRequest(): boolean {
  try {
    const age = Date.now() - Number(localStorage.getItem(ADD_REQUEST) ?? 0);
    localStorage.removeItem(ADD_REQUEST);
    return age >= 0 && age < ADD_REQUEST_LIMIT_MS;
  } catch {
    return false;
  }
}

type Reconnection = { result: Promise<string | null> };
/** The reconnect in progress. Everyone waits for the same one, so the wallet prompts once. */
const reconnectionAtom = atom<Reconnection>();

// Shared by connection entry points on this page, never persisted across reloads.
const extensionSeenAtom = atom(false);

function pruneAccountKeyedMap<T>(
  prev: Record<string, T>,
  allowed: Set<string>,
): Record<string, T> {
  if (allowed.size === 0) return {};
  const next: Record<string, T> = {};
  let changed = false;
  Object.entries(prev).forEach(([k, v]) => {
    if (allowed.has(k)) next[k] = v;
    else changed = true;
  });
  if (Object.keys(prev).length !== Object.keys(next).length) changed = true;
  return changed ? next : prev;
}

/** Jotai may type persisted atoms as possibly async; runtime storage here is sync. */
function asSyncAccountMap<T>(
  prev: Record<string, T> | Promise<Record<string, T>>,
): Record<string, T> {
  return prev instanceof Promise ? {} : prev;
}

function clearAccountKeyedMap<T>(
  prev: Record<string, T> | Promise<Record<string, T>>,
): Record<string, T> {
  const syncPrev = asSyncAccountMap(prev);
  return Object.keys(syncPrev).length === 0 ? syncPrev : {};
}

export function useWalletConnect() {
  const store = useStore();
  const wallet = useRef<Wallet | undefined>(undefined);
  const scanStopRef = useRef<null |(() => void)>(null);
  const scanConnectionRef = useRef<BrowserWindowMessageConnection | null>(null);
  const scanPromiseRef = useRef<Promise<Wallet | undefined> | null>(null);
  const reconnectionAttemptedRef = useRef(false);

  const [walletInfo, setWalletInfo] = useAtom(walletInfoAtom);
  const [scanningForAccounts, setScanningForAccounts] = useAtom(scanningForAccountsAtom);
  const [connectingWallet, setConnectingWallet] = useAtom(connectingWalletAtom);
  const [walletConnected, setWalletConnected] = useAtom(walletConnectedAtom);

  const location = useLocation();
  const navigate = useNavigate();
  const {
    aeSdk,
    scanForAccounts,
    addStaticAccount,
    setActiveAccount,
    setAccounts,
    activeAccount,
    accounts,
    sdkInitialized,
  } = useAeSdk();
  const setBalanceByAccount = useSetAtom(balanceAtom);
  const setAex9ByAccount = useSetAtom(aex9BalancesAtom);
  const setRecentActivitiesByAccount = useSetAtom(recentActivitiesAtom);
  const setLiquidityPositionsByAccount = useSetAtom(liquidityPositionsAtom);
  const activeAccountRef = useRef(activeAccount);
  const walletInfoRef = useRef(walletInfo);
  const walletConnectedRef = useRef(walletConnected);
  const connectingWalletRef = useRef(connectingWallet);
  const connectWalletRef = useRef<(() => Promise<string | null>) | null>(null);
  const reconnectWalletRef = useRef<(() => Promise<string | null>) | null>(null);
  const switchToExternalRef = useRef<((address?: string) => Promise<ExternalSwitch>) | null>(null);

  // Use only the current build network (mainnet or testnet; VITE_NETWORK)
  const availableNetworks = [CURRENT_NETWORK];

  // React equivalent of Vue watch for route query parameters
  useEffect(() => {
    async function checkAddressWalletConnection() {
      const query = Object.fromEntries(new URLSearchParams(location.search).entries());
      const hasAddressQuery = Boolean(query.address);

      if (query.address && (!activeAccount || takeAddRequest())) {
        const address = query.address as string;
        const addressValidation = validateHash(address);

        if (!addressValidation.valid) {
          navigate({ search: '' });
          return;
        }

        if (activeAccount) {
          setWalletConnected(false);
          setWalletInfo(undefined);
          setAccounts([]);
        }
        await addStaticAccount(address);
      }
      // Always consume this query param so future disconnects don't
      // auto-restore a static account from stale URL state.
      if (hasAddressQuery) {
        const keepReceiveTab = location.pathname === '/get-ae' && location.hash === '#receive-ae';
        navigate(keepReceiveTab ? { search: '', hash: location.hash } : { search: '' });
      }
    }
    checkAddressWalletConnection();
  }, [
    activeAccount, addStaticAccount, location.search, location.pathname, location.hash, navigate,
    setAccounts, setWalletConnected, setWalletInfo,
  ]);

  // Drop per-account caches for addresses no longer in this session (balance, tokens,
  // DEX activity / LP) so localStorage does not grow without bound across past accounts.
  useEffect(() => {
    if (!sdkInitialized) return;

    const allowed = new Set(
      [...(accounts ?? []), activeAccount].filter(Boolean) as string[],
    );
    if (allowed.size === 0) {
      if (walletInfo || connectingWallet || walletConnected) return;
      setBalanceByAccount(clearAccountKeyedMap);
      setAex9ByAccount(clearAccountKeyedMap);
      setRecentActivitiesByAccount(clearAccountKeyedMap);
      setLiquidityPositionsByAccount(clearAccountKeyedMap);
      return;
    }
    setBalanceByAccount((prev) => pruneAccountKeyedMap(asSyncAccountMap(prev), allowed));
    setAex9ByAccount((prev) => pruneAccountKeyedMap(asSyncAccountMap(prev), allowed));
    setRecentActivitiesByAccount((prev) => pruneAccountKeyedMap(asSyncAccountMap(prev), allowed));
    setLiquidityPositionsByAccount((prev) => pruneAccountKeyedMap(asSyncAccountMap(prev), allowed));
  }, [
    sdkInitialized,
    activeAccount,
    accounts,
    walletInfo,
    connectingWallet,
    walletConnected,
    setBalanceByAccount,
    setAex9ByAccount,
    setRecentActivitiesByAccount,
    setLiquidityPositionsByAccount,
  ]);

  // Cleanup any pending wallet detection when this hook's owner unmounts
  useEffect(() => () => {
    try {
      scanStopRef.current?.();
    } catch {
      // ignore
    } finally {
      scanStopRef.current = null;
    }
    try {
      scanConnectionRef.current?.disconnect?.();
    } catch {
      // ignore
    } finally {
      scanConnectionRef.current = null;
    }
  }, []);

  async function subscribeAddress({ resetActiveAccount = true, limitMs = 10_000 } = {}) {
    /*
         * Reset the active account to trigger
         * watchers once the wallet is connected
         * (skipped during silent reconnection to keep the restored session visible)
         */
    if (resetActiveAccount) setActiveAccount(undefined);
    const account = store.get(activeAccountAtom);
    return new Promise<string | undefined>((resolve, reject) => {
      setScanningForAccounts(true);
      const $timeout = setTimeout(() => {
        setScanningForAccounts(false);
        reject(new Error(i18n.t('common.messages.noWalletAccountConnected')));
      }, limitMs);

      (async () => {
        try {
          await aeSdk.subscribeAddress(
            // Runtime expects the string values ('subscribe'/'unsubscribe');
            // using the SDK const-enum breaks with TS isolatedModules.
            'subscribe' as any,
            'connected',
          );
          // The user signed out or changed accounts in the app while the wallet's prompt was open.
          const active = store.get(activeAccountAtom);
          if (!resetActiveAccount && active !== account && active !== aeSdk.addresses()[0]) {
            resolve(undefined);
            return;
          }
          const connectedAccount = await scanForAccounts();
          // Here rather than in the callers, so that an answer after the limit connects as well.
          if (connectedAccount) setWalletConnected(true);
          resolve(connectedAccount);
        } catch (error) {
          reject(error);
        } finally {
          setScanningForAccounts(false);
          clearTimeout($timeout);
        }
      })();
    });
  }

  /** Asks the wallet app for an account to use next to the ones that are already here. */
  async function deepLinkAddAccount() {
    try {
      localStorage.setItem(ADD_REQUEST, String(Date.now()));
    } catch {
      // The account then has to be added after logging out.
    }
    await deepLinkWalletConnect();
  }

  async function deepLinkWalletConnect() {
    const { origin, pathname, hash } = window.location;
    // The address is read from the query. A fragment before it swallows the callback.
    // Never include unrelated query data or private invitation fragments in wallet URLs.
    const base = origin + pathname;
    const section = pathname === '/get-ae' && hash === '#receive-ae' ? hash : '';
    openDeepLink({
      type: 'address',
      'x-success': `${base}?address={address}&networkId={networkId}${section}`,
      'x-cancel': base + section,
    });
  }

  async function connectWallet(): Promise<string | null> {
    return connectWalletForAction().catch(() => null);
  }

  // Interactive actions need to distinguish a rejected prompt from an RPC failure.
  async function connectWalletForAction(): Promise<string | null> {
    // A persisted session (active account + walletInfo) means the wallet was
    // already connected and only needs its RPC link re-established — a reconnect,
    // not a cold connect. Route it through the non-destructive path so a
    // cancelled or failed prompt cannot clear a session the user never left.
    if (activeAccountRef.current && walletInfoRef.current) {
      return reconnectWallet();
    }

    // Cold connect: reset all state and drop any stale wallet session first.
    setWalletConnected(false);
    setWalletInfo(undefined);
    setActiveAccount(undefined);
    setAccounts([]);

    try {
      await aeSdk.disconnectWallet();
    } catch {
      // It's valid to have no previous wallet session on first connect attempt.
    }

    setConnectingWallet(true);
    wallet.current ??= await scanForWallets();

    if (!wallet.current) {
      setConnectingWallet(false);
      if (!IS_IN_WALLET) {
        const seen = store.get(extensionSeenAtom) || walletInfoRef.current?.type === 'extension';
        if (!seen || window.confirm(`${i18n.t('common.extensionUnavailable')}\n\n${i18n.t('common.useWebWallet')}?`)) {
          await deepLinkWalletConnect();
        }
      }
      return null;
    }

    try {
      const newWalletInfo = await aeSdk.connectToWallet(wallet.current.getConnection());
      setWalletInfo(newWalletInfo);

      const connectedAccount = await subscribeAddress();
      if (!connectedAccount) throw new Error(i18n.t('common.messages.noWalletAccountConnected'));
      return connectedAccount;
    } catch (error) {
      await disconnectWallet();
      throw error;
    } finally {
      setConnectingWallet(false);
    }
  }
  connectWalletRef.current = connectWallet;

  /**
   * Silently re-establish the wallet connection after a page refresh.
   *
   * The SDK only emits onAddressChange over an active RPC connection created by
   * connectToWallet, so without this the restored session is read-only and
   * account switches in the extension go unnoticed. Unlike connectWallet, this
   * never clears the restored session up front, never opens a deep link, and
   * keeps the static (read-only) account usable if the wallet does not answer.
   * In the wallet's in-app browser deep links can't reach the wallet, so there
   * a session the wallet doesn't take back is dropped instead.
   */
  async function reconnectWallet(): Promise<string | null> {
    const running = store.get(reconnectionAtom);
    if (running) return running.result;

    setConnectingWallet(true);
    const reconnection: Reconnection = {
      result: reestablishWalletConnection().then(async (connectedAccount) => {
        // Signing out ends it early, and another connection may be under way by now.
        if (store.get(reconnectionAtom) !== reconnection) return null;
        if (!connectedAccount && IS_IN_APP_BROWSER) await disconnectWallet();
        store.set(reconnectionAtom, undefined);
        setConnectingWallet(false);
        return connectedAccount;
      }),
    };
    store.set(reconnectionAtom, reconnection);
    return reconnection.result;
  }
  reconnectWalletRef.current = reconnectWallet;

  async function reestablishWalletConnection(): Promise<string | null> {
    const account = store.get(activeAccountAtom);
    const accountChanged = () => store.get(activeAccountAtom) !== account;
    try {
      // Only an extension (desktop) or the wallet hosting this page can answer; elsewhere
      // keep the default (short) detection window so we fail fast to static mode.
      const detectionTimeout = (IS_MOBILE || IS_SAFARI) && !IS_IN_WALLET
        ? undefined
        : RECONNECT_WALLET_DETECTION_TIMEOUT_MS;
      // An open connection is kept: closing it signs the user out, and the extension then stays
      // silent until the page reloads.
      if (!aeSdk.rpcClient) {
        wallet.current ??= await scanForWallets(detectionTimeout);
        if (accountChanged()) return null;
        store.set(walletNotFoundAtom, !wallet.current);
        if (!wallet.current) return null;

        const newWalletInfo = await aeSdk.connectToWallet(wallet.current.getConnection());
        if (accountChanged()) return null;
        setWalletInfo(newWalletInfo);
      }
      return await subscribeAddress({
        resetActiveAccount: false, limitMs: RECONNECT_PROMPT_LIMIT_MS,
      }) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Moves the app to an account of the user's extension. Only once the extension answered with that
   * very account: until then, and when it fails, the app stays on the account it was on. Without an
   * address, any account but the active one will do.
   */
  async function switchToExternal(wanted?: string): Promise<ExternalSwitch> {
    await store.get(reconnectionAtom)?.result;
    const account = store.get(activeAccountAtom);
    const used = store.get(externalAccountsAtom) as ExternalAccount[];
    let info = store.get(walletInfoAtom)
      ?? used.find(({ walletInfo: { type } = {} }) => type === 'extension')?.walletInfo;
    let promptLimit: ReturnType<typeof setTimeout> | undefined;
    setConnectingWallet(true);
    try {
      if (!aeSdk.rpcClient) {
        wallet.current ??= await scanForWallets();
        if (!wallet.current) return 'not-found';
        info = await aeSdk.connectToWallet(wallet.current.getConnection());
      }
      await Promise.race([
        // As in subscribeAddress, the runtime expects the string values.
        aeSdk.subscribeAddress('subscribe' as any, 'connected'),
        new Promise((_resolve, reject) => {
          promptLimit = setTimeout(() => reject(new Error('No answer')), RECONNECT_PROMPT_LIMIT_MS);
        }),
      ]);
      // The user moved to another account, or signed out, while the wallet's prompt was open.
      if (store.get(activeAccountAtom) !== account) return 'failed';
      const [address] = aeSdk.addresses();
      if (!address) return 'failed';
      if (wanted ? address !== wanted : address === account) return 'other-account';
      store.set(walletNotFoundAtom, false);
      setWalletInfo(info);
      setWalletConnected(true);
      setAccounts([address]);
      setActiveAccount(address);
      return 'switched';
    } catch {
      return 'failed';
    } finally {
      clearTimeout(promptLimit);
      setConnectingWallet(false);
    }
  }
  switchToExternalRef.current = switchToExternal;

  useEffect(() => {
    activeAccountRef.current = activeAccount;
  }, [activeAccount]);

  useEffect(() => {
    walletInfoRef.current = walletInfo;
  }, [walletInfo]);

  useEffect(() => {
    walletConnectedRef.current = walletConnected;
  }, [walletConnected]);

  useEffect(() => {
    connectingWalletRef.current = connectingWallet;
  }, [connectingWallet]);

  async function disconnectWallet() {
    // Hard-clear persisted wallet session first to avoid instant reconnect on refresh.
    try {
      localStorage.removeItem('account:activeAccount');
      localStorage.removeItem('wallet:walletInfo');
      localStorage.removeItem('wallet:balance');
      localStorage.removeItem('dex:recentActivities');
      localStorage.removeItem('liquidityPositions');
      localStorage.removeItem('wallet:externalAccounts');
    } catch {
      // ignore storage errors
    }
    // Stop any in-flight wallet detection and close message connection to prevent auto-reconnect.
    try {
      scanStopRef.current?.();
    } catch {
      // ignore
    } finally {
      scanStopRef.current = null;
    }
    try {
      scanConnectionRef.current?.disconnect?.();
    } catch {
      // ignore
    } finally {
      scanConnectionRef.current = null;
    }
    scanPromiseRef.current = null;
    // Drop cached wallet so we can't reconnect using a stale connection.
    wallet.current = undefined;

    store.set(reconnectionAtom, undefined);
    setConnectingWallet(false);
    setWalletInfo(undefined);
    store.set(externalAccountsAtom, []);

    setWalletConnected(false);
    setActiveAccount(undefined);
    setAccounts([]);
    setBalanceByAccount({});
    setAex9ByAccount({});
    setRecentActivitiesByAccount({});
    setLiquidityPositionsByAccount({});
    try {
      await aeSdk.disconnectWallet();
    } catch {
      //
    }
  }

  /**
   * Scan for wallets
   * @param timeoutMs - overrides the default detection window (see reestablishWalletConnection)
   */
  async function scanForWallets(timeoutMs?: number): Promise<Wallet | undefined> {
    // Concurrency guard: reuse the in-flight scan rather than starting a duplicate.
    if (scanPromiseRef.current) return scanPromiseRef.current;

    const promise = new Promise<Wallet | undefined>((resolve) => {
      const scannerConnection = new BrowserWindowMessageConnection();
      scanConnectionRef.current = scannerConnection;

      // stopScan is assigned synchronously below; both async callbacks only fire
      // after the current tick, so stopScan is always initialised by then.
      let stopScan: (() => void) | undefined;

      const cleanup = () => {
        try { stopScan?.(); } catch { /* ignore */ }
        try { scannerConnection.disconnect?.(); } catch { /* ignore */ }
        scanStopRef.current = null;
        scanConnectionRef.current = null;
        scanPromiseRef.current = null;
      };

      const $walletConnectTimeout = setTimeout(
        () => {
          cleanup();
          resolve(undefined);
        },
        timeoutMs ?? ((IS_MOBILE || IS_SAFARI) && !IS_IN_WALLET ? 100 : 4000),
      );

      const handleWallets = async ({
        newWallet,
      }: {
        newWallet?: Wallet | undefined;
        wallets: Wallets;
      }) => {
        clearTimeout($walletConnectTimeout);
        cleanup();
        if (newWallet?.info?.type === 'extension') store.set(extensionSeenAtom, true);
        resolve(newWallet);
      };

      stopScan = walletDetector(scannerConnection, handleWallets);
      scanStopRef.current = stopScan;
    });

    scanPromiseRef.current = promise;
    return promise;
  }

  /**
   * Attempt to reconnect using persisted wallet state.
   * This is called once on app initialization to restore previous wallet connection.
   */
  const attemptReconnection = useCallback(async () => {
    // Ahead of the early returns: a later signature reconnects through the atom, even on a page
    // where nothing does so now.
    store.set(reconnectWalletAtom, {
      reconnect: () => reconnectWalletRef.current(),
      switchTo: (address) => switchToExternalRef.current(address),
    });

    // Prevent multiple reconnection attempts
    if (reconnectionAttemptedRef.current) {
      return;
    }

    // Guard against concurrent operations
    if (connectingWalletRef.current || walletConnectedRef.current) {
      return;
    }

    // Only a session that was actually connected to a wallet (persisted
    // walletInfo) can be re-established. Leave the attempted flag unset on
    // early return so a later call can retry once persisted state is in place.
    if (!activeAccountRef.current || !walletInfoRef.current) {
      return;
    }

    reconnectionAttemptedRef.current = true;
    await reconnectWalletRef.current?.();
  }, [store]);

  // Monitor wallet connection health - if walletInfo exists but connection is lost, clear state
  useEffect(() => {
    if (!aeSdk || !walletConnected || !walletInfo) return undefined;

    // Set up a health check interval to detect stale connections
    const healthCheckInterval = setInterval(async () => {
      try {
        // eslint-disable-next-line no-underscore-dangle
        const accountsCurrent = aeSdk._accounts?.current || {};
        const hasAccounts = Object.keys(accountsCurrent).length > 0;

        // If we think we're connected but have no accounts, the connection is stale
        if (!hasAccounts) {
          setWalletConnected(false);
          setWalletInfo(undefined);
          wallet.current = undefined;
        }
      } catch {
        // Connection check failed, mark as disconnected
        setWalletConnected(false);
      }
    }, 5000); // Check every 5 seconds

    return () => {
      clearInterval(healthCheckInterval);
    };
  }, [aeSdk, walletConnected, walletInfo, setWalletConnected, setWalletInfo]);

  return {
    walletInfo,
    attemptReconnection,
    connectWallet,
    connectWalletForAction,
    deepLinkWalletConnect,
    deepLinkAddAccount,
    disconnectWallet,
    scanForWallets,
    connectingWallet,
    scanningForAccounts,
    walletConnected,
    availableNetworks,
  };
}
