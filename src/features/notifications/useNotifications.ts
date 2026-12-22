/**
 * React binding for {@link NotificationFeedClient}. Wires the æternity SDK
 * (active account + wallet message signing) and the configured API origin into
 * one client instance per connected account, and exposes the reconciled feed
 * state to the UI.
 *
 * Nothing here signs or connects automatically — the caller triggers `connect()`
 * from a user gesture, so the wallet prompt is never a surprise on page load.
 */
import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { useAeSdk, useWalletConnect } from '@/hooks';
import { useWalletReconnect } from '@/hooks/useWalletReconnect';
import { CONFIG } from '@/config';
import { indexForAddress } from '@/features/wallet/manifest-store';
import i18n from '@/i18n';
import { IS_IN_WALLET } from '@/utils/constants';
import { signAndVerifyLinkMessage } from '@/utils/signLinkMessage';
import { normalizeAddress } from '@/utils/walletSdk';
import {
  NotificationFeedClient,
  isPushSupported,
  type FeedItem,
  type PushState,
} from './notification-feed-client';
import { SessionExpiredError } from './session-expired-error';

export function apiBaseUrl(): string {
  // Allow pointing ONLY the notifications backend at a local API (e.g.
  // http://localhost:3000) for testing, without repointing the whole app's API
  // (OpenAPI.BASE) via VITE_SUPERHERO_API_URL. Falls back to the app API origin.
  const override = (import.meta as any)?.env?.VITE_NOTIFICATIONS_API_URL as
    | string
    | undefined;
  return (override || CONFIG.SUPERHERO_API_URL || CONFIG.BACKEND_URL || '').replace(
    /\/$/,
    '',
  );
}

export interface UseNotifications {
  /** Whether a session is bootstrapped and the socket is (or is being) opened. */
  connected: boolean;
  connecting: boolean;
  error: string | null;
  items: FeedItem[];
  unreadCount: number;
  pushState: PushState;
  pushSupported: boolean;
  /** Bootstrap session (one signature) + open the live socket. User-gesture. */
  connect: () => Promise<void>;
  /** Tear down the socket (e.g. on logout). */
  disconnect: () => void;
  /**
   * Re-sync the feed + unread count from REST, the source of truth. No-op when no
   * session exists yet, so it can never trigger a wallet prompt. Call it when the
   * user opens the feed: the live socket is best-effort and gives up after a
   * bounded number of failures, and this is the path that still works after it has.
   */
  refresh: () => Promise<void>;
  /** Mark some or (default) all items read. */
  markRead: (ids?: number[]) => Promise<void>;
  /** Enable native browser push. User-gesture (permission prompt). */
  enablePush: () => Promise<void>;
  /** Unsubscribe browser push. */
  disablePush: () => Promise<void>;
  /** The most recent live item, for a raw alert/toast in the MVP UI. */
  lastLive: FeedItem | null;
  /** Bearer of `address`'s session for gated reads (price alerts), or null. Never prompts. */
  sessionToken: (address: string) => string | null;
}

/**
 * User-facing text for a failed "Turn on notifications".
 *
 * The wallet-reconnect helper throws a bare "Your wallet is not connected" when
 * there is no wallet to sign with. Shown as-is under the CTA it reads like a
 * fault (superhero#733); say what to do instead.
 */
export function connectErrorMessage(e: unknown): string {
  const message = e instanceof Error ? e.message : '';
  if (message && message === i18n.t('common.messages.walletNotConnected')) {
    return 'Connect your wallet first, then turn on notifications.';
  }
  return message || 'Failed to connect notifications';
}

/**
 * The wallet signer shared by the notification feed and price alerts: wakes the
 * wallet session if the account has one, then signs and locally verifies an
 * intent message. Stable identity, so effects depending on it do not re-run per
 * render.
 */
export interface NotificationSigner {
  activeAccount: string | undefined;
  /** Rejects unless `address`, the account the message names, is still the active one. */
  signNotificationMessage: (message: string, address: string) => Promise<string>;
  /**
   * Whether the active account signs over a wallet session (extension, or the
   * wallet hosting this page) rather than with a passkey or a link to the wallet
   * app. A saved `walletInfo` counts: that session is re-established on demand.
   */
  signsOverWalletSession: () => boolean;
}

export function useNotificationSigner(): NotificationSigner {
  const {
    activeAccount,
    aeSdk,
    addStaticAccount,
    signMessage,
  } = useAeSdk();
  const {
    connectWallet,
    walletConnected,
    walletInfo,
    connectingWallet,
  } = useWalletConnect();

  // Re-establish the wallet RPC session before signing. This is the piece that
  // makes the extension popup actually appear: `signMessage` only prompts when
  // the aepp SDK has a LIVE connection to the wallet. `requireWalletConnectedForSigner`
  // forces a real `connectWallet()` when the session is dormant (walletInfo
  // persisted but not connected), instead of silently falling back to the
  // deep-link flow. Same config as the sponsored-claim flow (useClaimChainName).
  const waitForWalletReconnect = useWalletReconnect({
    activeAccount,
    signerSdks: [aeSdk],
    walletConnected,
    walletInfo,
    connectingWallet,
    connectWallet,
    restoreAccount: addStaticAccount,
    requireWalletConnectedForSigner: true,
  });

  // Keep the latest identities in refs so the signer callback below can stay
  // STABLE (`[]` deps). If it changed identity per render, the client-rebuild
  // effect (which depends on it and calls setState) would loop forever.
  const activeAccountRef = useRef<string | undefined>(activeAccount);
  activeAccountRef.current = activeAccount;
  const addStaticAccountRef = useRef(addStaticAccount);
  addStaticAccountRef.current = addStaticAccount;
  const signMessageRef = useRef(signMessage);
  signMessageRef.current = signMessage;
  const waitForWalletReconnectRef = useRef(waitForWalletReconnect);
  waitForWalletReconnectRef.current = waitForWalletReconnect;
  const hasWalletSessionRef = useRef(false);
  hasWalletSessionRef.current = walletConnected || !!walletInfo;

  const signsOverWalletSession = useCallback(() => {
    const address = activeAccountRef.current;
    if (address && indexForAddress(address) !== null) return false;
    // Links to the wallet app do not work inside the wallet's own browser.
    return hasWalletSessionRef.current || IS_IN_WALLET;
  }, []);

  // The signer the feed client uses to mint its session. Same schema as the
  // sponsored-claim / profile flows: wake the wallet RPC session (so the
  // extension shows its signing popup), register the account on the static SDK
  // (so the mobile wallet deep-link signer is available), then sign AND locally
  // verify the challenge — returning a normalized hex signature the backend
  // accepts (it verifies with the same `verifyAeAddressSignature` util).
  const signNotificationMessage = useCallback(async (
    message: string,
    address: string,
  ): Promise<string> => {
    const assertStillActive = () => {
      const active = activeAccountRef.current;
      if (!active) throw new Error('Connect your wallet first.');
      if (normalizeAddress(active) !== normalizeAddress(address)) {
        throw new Error('Connected wallet account changed; reconnect and try again.');
      }
    };
    assertStillActive();
    // Passkey and wallet app accounts have no session to wait for.
    if (signsOverWalletSession()) await waitForWalletReconnectRef.current(address);
    // Again after the wait: addStaticAccount also selects the account, so it would
    // undo a switch made meanwhile.
    assertStillActive();
    try {
      await addStaticAccountRef.current?.(address);
    } catch {
      // Non-fatal: signing can still go through the active wallet session.
    }
    return signAndVerifyLinkMessage(address, signMessageRef.current, message);
  }, [signsOverWalletSession]);

  return { activeAccount, signNotificationMessage, signsOverWalletSession };
}

export function useNotifications(): UseNotifications {
  const {
    activeAccount, signNotificationMessage, signsOverWalletSession,
  } = useNotificationSigner();

  const clientRef = useRef<NotificationFeedClient | null>(null);
  /**
   * The client instance whose start() has already been issued.
   *
   * The "am I already connecting/connected?" guard has to be a ref, not the
   * `connected`/`connecting` state: it is read by callbacks that must stay stable
   * (the auto-connect effect depends on `connect`), and it is set SYNCHRONOUSLY, so
   * an auto-connect and a click landing in the same tick cannot both call start()
   * — which is a full re-bootstrap, not a no-op.
   */
  const startedClientRef = useRef<NotificationFeedClient | null>(null);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pushState, setPushState] = useState<PushState>('default');
  const [lastLive, setLastLive] = useState<FeedItem | null>(null);

  // Rebuild the client whenever the account (or signer) changes; tear down the
  // previous account's socket so notifications never cross accounts.
  useEffect(() => {
    clientRef.current?.stop();
    clientRef.current = null;
    startedClientRef.current = null;
    setConnected(false);
    setConnecting(false);
    setItems([]);
    setUnreadCount(0);
    setLastLive(null);
    setError(null);
    // Push subscriptions are per-account (see notification-feed-client's
    // pushMarkerKey) — don't carry the previous account's state over while the
    // new client's getPushState() recomputes.
    setPushState('default');

    if (!activeAccount) return undefined;

    const client = new NotificationFeedClient({
      baseUrl: apiBaseUrl(),
      address: activeAccount,
      signMessage: signNotificationMessage,
      canRenewUnprompted: signsOverWalletSession,
      onSessionExpired: () => {
        if (clientRef.current !== client) return;
        startedClientRef.current = null;
        setConnected(false);
      },
      onItems: setItems,
      onUnreadCount: setUnreadCount,
      onNotification: (item) => setLastLive(item),
      debug: !!(import.meta as any)?.env?.DEV,
    });
    clientRef.current = client;

    return () => {
      clientRef.current?.stop();
      clientRef.current = null;
      startedClientRef.current = null;
    };
  }, [activeAccount, signNotificationMessage, signsOverWalletSession]);

  // Reflect the current push subscription state once a client exists. Depends on
  // activeAccount too (not just connected) — switching between two accounts that
  // are both currently disconnected wouldn't otherwise toggle `connected` and the
  // freshly reset 'default' would never get recomputed against the new account's
  // own marker (see notification-feed-client's pushMarkerKey).
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;
    (async () => {
      let next = await client.getPushState();
      // 'default' only means "not subscribed here". When the server publishes no
      // VAPID key, push can't be turned on at all, so report that instead of
      // offering a prompt that can only fail. Asked once connected: the key route
      // is public, but there is no prompt to show before then anyway.
      if (next === 'default' && connected && !(await client.isPushConfigured())) {
        next = 'unconfigured';
      }
      if (clientRef.current === client) setPushState(next);
    })().catch(() => {});
  }, [connected, activeAccount]);

  const startFeed = useCallback(async (fromClick: boolean) => {
    const client = clientRef.current;
    if (!client || startedClientRef.current === client) return;
    startedClientRef.current = client;
    setConnecting(true);
    setError(null);
    // Without one, start() itself signs, and a click is worth one signature.
    const hadSession = client.hasCachedSession();
    try {
      try {
        await client.start();
      } catch (e) {
        const canSignNow = fromClick && hadSession && e instanceof SessionExpiredError
          && clientRef.current === client;
        if (!canSignNow) throw e;
        // The cached session turned out dead and is gone now, so this start signs.
        startedClientRef.current = client;
        await client.start();
      }
      // The active account can change while a wallet signature is in flight —
      // the account-change effect then swaps clientRef to a different (or no)
      // client. This call's `client` is now stale: it finished starting, but
      // it's not the account the UI currently shows, so its connected/pushState
      // must not be applied (that effect already reset those for the new
      // account, and applying this would incorrectly mark it "connected").
      if (clientRef.current !== client) return;
      const nextPushState = await client.getPushState();
      // Also cleared when the session expired meanwhile.
      if (startedClientRef.current !== client) return;
      setConnected(true);
      setPushState(nextPushState);
    } catch (e) {
      // Release the guard so the CTA can retry this same client.
      if (startedClientRef.current === client) startedClientRef.current = null;
      const endedQuietly = !fromClick && e instanceof SessionExpiredError;
      if (clientRef.current === client && !endedQuietly) {
        setError(connectErrorMessage(e));
      }
    } finally {
      if (clientRef.current === client) setConnecting(false);
    }
  }, []);

  const connect = useCallback(() => startFeed(true), [startFeed]);

  // Auto-connect when a session is already cached. `start()` reuses it with no
  // wallet interaction (see NotificationFeedClient.hasCachedSession). Should the
  // server reject it, only an account with a wallet session is asked to re-sign.
  // Without this the bell reads zero unread on every reload for a user who has
  // already enabled notifications: `connected` gates the badge and the list, and
  // only a click used to set it. Push subscribers felt it worst — an OS
  // notification would open the app onto an apparently empty feed.
  useEffect(() => {
    if (!clientRef.current?.hasCachedSession()) return;
    // startFeed() reports its own failures through `error`, so there is nothing to
    // handle here; the catch only exists so this can never become an unhandled
    // rejection if that changes.
    startFeed(false).catch(() => {});
  }, [activeAccount, startFeed]);

  const disconnect = useCallback(() => {
    clientRef.current?.stop();
    // Deliberately reopened: stop() leaves the client restartable (the cached
    // session survives), so the CTA has to be able to start it again.
    startedClientRef.current = null;
    setConnected(false);
  }, []);

  const markRead = useCallback(async (ids?: number[]) => {
    await clientRef.current?.markRead(ids);
  }, []);

  const refresh = useCallback(async () => {
    const client = clientRef.current;
    // Never let a UI-triggered refresh MINT a session: opening the panel must not
    // pop a wallet signature. With no session cached there is nothing to re-sync
    // anyway — the panel shows the connect CTA instead.
    if (!client?.hasCachedSession()) return;
    await client.refresh();
  }, []);

  const enablePush = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    setError(null);
    try {
      // Ensure a session exists first so the subscribe POST is authorized. Keyed
      // off the ref rather than `connected`, which lags a tick behind an
      // auto-connect that has already started this client — restarting it here
      // would tear down a live socket and rebuild it for nothing.
      if (startedClientRef.current !== client) {
        startedClientRef.current = client;
        await client.start();
        // The active account can change during start() / the permission prompt /
        // subscribe; the account-change effect then swaps clientRef. This stale
        // client's result must not mark the new account connected/subscribed —
        // same guard as connect().
        if (clientRef.current !== client) return;
        setConnected(true);
      }
      const state = await client.enablePush();
      if (clientRef.current !== client) return;
      setPushState(state);
      if (state === 'unconfigured') {
        setError('Browser push is not configured on the server (no VAPID key).');
      } else if (state === 'denied') {
        setError('Browser notifications were blocked in this browser.');
      }
    } catch (e) {
      // An expired session brings the "Turn on notifications" button back instead.
      if (clientRef.current === client && !(e instanceof SessionExpiredError)) {
        setError(e instanceof Error ? e.message : 'Failed to enable browser push');
      }
    }
  }, []);

  const disablePush = useCallback(async () => {
    setError(null);
    try {
      await clientRef.current?.disablePush();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to disable browser push');
    }
    const next = await (clientRef.current?.getPushState()
      ?? Promise.resolve<PushState>('default'));
    setPushState(next);
  }, []);

  // clientRef keeps the previous account's client until the account-change effect
  // runs, and that runs after the children's effects, where their queries fetch.
  const sessionToken = useCallback(
    (address: string) => clientRef.current?.sessionToken(address) ?? null,
    [],
  );

  return {
    connected,
    connecting,
    error,
    items,
    unreadCount,
    pushState,
    pushSupported: isPushSupported(),
    connect,
    disconnect,
    refresh,
    markRead,
    enablePush,
    disablePush,
    lastLive,
    sessionToken,
  };
}
