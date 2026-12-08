import WebSocketClient from '@/libs/WebSocketClient';
import { createInlineSdkAccount } from '@/features/wallet/inline-sdk-account';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { requestUnlock } from '@/features/wallet/unlock-broker';
import { createIndexedDbVaultStore } from '@/features/wallet/vault-store';
import {
  AeSdk, AeSdkAepp, CompilerHttp, Encoded, Node,
} from '@aeternity/aepp-sdk';
import { useAtom } from 'jotai';
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useEffect, useMemo, useRef, useState,
} from 'react';
import { activeAccountAtom } from '../atoms/accountAtoms';
import {
  TX_QUEUE_ACK_CHANNEL,
  TX_QUEUE_REQUEST_PREFIX,
  TX_QUEUE_RESULT_PREFIX,
  type MessageSignRequest,
  transactionsQueueAtom,
} from '../atoms/txQueueAtoms';
import { walletInfoAtom } from '../atoms/walletAtoms';
import { useModal } from '../hooks/useModal';
import { CURRENT_NETWORK } from '../utils/constants';
import { safeLocalStringStorage } from '../utils/jotaiSafeLocalStorage';
import { INetwork } from '../utils/types';
import { createDeepLinkUrl, openDeepLink } from '../utils/url';
import {
  TX_QUEUE_ACK_MESSAGE,
  clearSignRequestPending,
  createQueueChannel,
  createSignRequestId,
  markSignRequestPending,
  postQueueMessage,
  readTransactionResponse,
  validateTransactionResponse,
} from '../utils/txQueueRelay';

type TxQueueEntry = {
  status: string;
  signUrl: string;
  tx?: Encoded.Transaction;
  transaction?: Encoded.Transaction;
  message?: string;
  signature?: string;
};

type SignMessageOptions = {
  request?: MessageSignRequest;
};

export const AeSdkContext = createContext<{
  aeSdk: AeSdkAepp,
  staticAeSdk: AeSdk,
  sdkInitialized: boolean,
  activeAccount: string,
  currentBlockHeight: number,
  activeNetwork: INetwork,
  accounts: string[],
  setActiveAccount:(account: string) => void,
  setAccounts: (accounts: string[]) => void,
  getCurrentGeneration: () => void,
  addStaticAccount: (account: string) => void,
  signMessage: (message: string, options?: SignMessageOptions) => Promise<string>,
  setActiveNetwork: (network: INetwork) => void,
  setTransactionsQueue: (queue: Record<string, TxQueueEntry>) => void,
  initSdk: () => void,
  scanForAccounts: () => Promise<string | undefined>,
  nodes: { instance: Node; name: string }[],
    }>(null);

const nodes: { instance: Node; name: string }[] = [
  {
    name: CURRENT_NETWORK.name,
    instance: new Node(CURRENT_NETWORK.url),
  },
];

const bytesToHex = (bytes: Uint8Array | number[]) => Array.from(bytes)
  .map((byte) => byte.toString(16).padStart(2, '0'))
  .join('');

/** Device vault for the inline wallet. Lazy per call — no IndexedDB is opened until a signature. */
const inlineVaultStore = createIndexedDbVaultStore();

/**
 * The in-page unlock + WYSIWYS confirmation surface the inline signer blocks on.
 * Lazy-loaded so its crypto stack stays in its own chunk and is fetched on demand
 * — only ever reached when the inline signer actually installs (a known inline
 * account), so a session that only ever connects an external wallet never
 * fetches it.
 */
const WalletSignPrompt = lazy(() => import('@/features/wallet/components/WalletSignPrompt'));

/**
 * The vault index `address` derives under when it signs in-page through the
 * inline wallet, or `null` when it belongs on the delegated (`superhero://`
 * deep-link + `localStorage` poll + `BroadcastChannel`) relay.
 *
 * ONE condition decides it: the address is a known inline account in the
 * cleartext manifest — a wallet this device created or imported in-page, whose
 * key material is right here. That is the whole safety property, and it is the
 * only one that ever was. It keeps a user who connected an EXTERNAL wallet
 * (extension, `wallet.superhero.com`, WalletConnect) on the delegated relay,
 * because we must never claim to sign for a key we don't hold.
 *
 * `isStandalone()` and the `INLINE_WALLET_ENABLED` build flag used to sit in
 * front of it, restricting the inline signer to an installed PWA. They are gone
 * on purpose. Neither was a security boundary — isStandalone is documented-
 * spoofable, and under same-origin custody the inline path in a browser tab
 * changes nothing about the security story — but together they broke the web
 * passkey flow they were supposed to protect: `PasskeyConnectCard` created a
 * real, fundable account from the passkey, then this lookup refused it and every
 * signature was routed to an external wallet that has never held that key. The
 * manifest check below is what makes that impossible, in a tab and in the PWA
 * alike.
 *
 * Every route to a signature resolves the account through this one lookup so
 * they cannot drift.
 */
export const inlineSignerIndex = (address: string): number | null => indexForAddress(address);

/**
 * The inline account for `address`: it signs in-page with user verification +
 * WYSIWYS confirm on EVERY signature via `requestUnlock` (`unlock-broker.ts` →
 * `WalletSignPrompt`), then unseal → derive → sign → drop. No unlocked seed is
 * cached between signatures — see `inline-signer.ts`.
 */
const inlineAccount = (address: string, index: number, networkId?: string) => (
  createInlineSdkAccount({
    address, index, store: inlineVaultStore, unlock: requestUnlock, networkId,
  })
);

/**
 * Signer-factory swap point.
 *
 * Exported as a plain function (not a hook) so it can be unit-tested in
 * isolation from React lifecycle / SDK initialization.
 */
export const makeSigner = (
  address: string,
  createDelegatedAccount: (addr: string) => unknown,
  networkId?: string,
): unknown => {
  const index = inlineSignerIndex(address);
  if (index === null) return createDelegatedAccount(address);
  return inlineAccount(address, index, networkId);
};

const normalizeSignatureResult = (signature: any): string => {
  if (typeof signature === 'string') return signature;
  if (signature instanceof Uint8Array || Array.isArray(signature)) return bytesToHex(signature);
  if (typeof signature?.signature === 'string') return signature.signature;
  if (signature?.signature instanceof Uint8Array || Array.isArray(signature?.signature)) {
    return bytesToHex(signature.signature);
  }
  throw new Error('Wallet did not return a valid signature');
};

/**
 * In-page signature for an inline account, or `null` when `address` is not one
 * and the caller must fall through to the delegated relay. Builds the account
 * here rather than resolving it off the static sdk: that registry can still hold
 * the DELEGATED account for this address, whose `signMessage` is the provider's
 * own — signing through it would recurse.
 */
export const signMessageInline = (
  address: string | undefined,
  message: string,
): Promise<string> | null => {
  const index = address ? inlineSignerIndex(address) : null;
  if (!address || index === null) return null;
  return inlineAccount(address, index).signMessage(message).then(normalizeSignatureResult);
};

export const AeSdkProvider = ({ children }: { children: React.ReactNode }) => {
  const aeSdkRef = useRef<AeSdkAepp>(undefined);
  const staticAeSdkRef = useRef<AeSdk | null>(null);
  const [sdkInitialized, setSdkInitialized] = useState(false);
  const [activeAccount, setActiveAccount] = useAtom(activeAccountAtom);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [currentBlockHeight, setCurrentBlockHeight] = useState<number | null>(null);
  const [activeNetwork, setActiveNetwork] = useState<INetwork>(CURRENT_NETWORK);
  const [transactionsQueue, setTransactionsQueue] = useAtom(transactionsQueueAtom);
  const [walletInfo, setWalletInfo] = useAtom(walletInfoAtom);
  const transactionsQueueRef = useRef(transactionsQueue);
  const activeAccountRef = useRef<string | undefined>(activeAccount);
  const walletInfoRef = useRef<typeof walletInfo>(walletInfo);
  const networkIdRef = useRef(activeNetwork.networkId);
  networkIdRef.current = activeNetwork.networkId;
  const delegatedRequestsRef = useRef(new Set<AbortController>());
  const generationPollIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const { openModal } = useModal();

  // Keep the refs in sync with the atom values
  useEffect(() => {
    transactionsQueueRef.current = transactionsQueue;
  }, [transactionsQueue]);

  useEffect(() => {
    activeAccountRef.current = activeAccount;
  }, [activeAccount]);
  useEffect(() => {
    walletInfoRef.current = walletInfo;
  }, [walletInfo]);

  useEffect(() => () => {
    delegatedRequestsRef.current.forEach((request) => request.abort());
  }, []);

  // Cleanup generation polling interval on unmount
  useEffect(() => () => {
    if (generationPollIntervalRef.current) {
      clearInterval(generationPollIntervalRef.current);
    }
  }, []);

  const getCurrentGeneration = useCallback((sdk?: AeSdkAepp) => {
    const targetSdk = sdk || aeSdkRef.current;
    if (!targetSdk) return;
    targetSdk.getCurrentGeneration().then((result) => {
      setCurrentBlockHeight(result.keyBlock.height);
    });
  }, [aeSdkRef]);

  const signMessage = useCallback(async (
    message: string,
    options?: SignMessageOptions,
  ): Promise<string> => {
    // Inline accounts live on the static sdk, not the AeSdkAepp, so the aepp
    // attempt below would fail "not connected" and deep-link out to the installed
    // wallet — from the very device that holds the seed.
    const inline = signMessageInline(activeAccountRef.current, message);
    if (inline) return inline;

    const signer = aeSdkRef.current as any;
    if (typeof signer?.signMessage === 'function') {
      try {
        return normalizeSignatureResult(await signer.signMessage(message));
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error || '');
        if (!/not connected|not.*wallet|wallet.*not|no.*wallet/i.test(errorMessage)) {
          throw error;
        }
      }
    }

    const uniqueId = Math.random().toString(36).substring(7);
    const currentDomain = new URL(window.location.href).origin;
    const successUrl = new URL(`${currentDomain}/tx-queue/${uniqueId}`);
    successUrl.searchParams.set('signature', '{signature}');
    successUrl.searchParams.set('status', 'completed');
    const cancelUrl = new URL(`${currentDomain}/tx-queue/${uniqueId}`);
    cancelUrl.searchParams.set('status', 'cancelled');

    const signUrl = createDeepLinkUrl({
      type: 'sign-message',
      message,
      'x-success': decodeURI(successUrl.href),
      'x-cancel': decodeURI(cancelUrl.href),
    });

    setTransactionsQueue((prev) => ({
      ...prev,
      [uniqueId]: {
        status: 'pending',
        message,
        signUrl,
      },
    }));

    return new Promise((resolve, reject) => {
      const ackChannel = createQueueChannel(TX_QUEUE_ACK_CHANNEL);
      const storedResultKey = `${TX_QUEUE_RESULT_PREFIX}${uniqueId}`;
      const storedRequestKey = `${TX_QUEUE_REQUEST_PREFIX}${uniqueId}`;
      if (options?.request) {
        safeLocalStringStorage.setItem(storedRequestKey, JSON.stringify(options.request));
      }
      const windowFeatures = [
        'name=Superhero Wallet',
        'width=362',
        'height=594',
        'toolbar=false',
        'location=false',
        'menubar=false',
        'popup',
      ].join(',');

      let interval: NodeJS.Timeout | null = null;
      let timeout: NodeJS.Timeout | null = null;
      let newWindow: Window | null = openDeepLink({
        type: 'sign-message',
        message,
        'x-success': decodeURI(successUrl.href),
        'x-cancel': decodeURI(cancelUrl.href),
        target: '_blank',
        windowFeatures,
      });
      let isCleanedUp = false;

      const cleanup = () => {
        if (isCleanedUp) return;
        isCleanedUp = true;
        if (interval) {
          clearInterval(interval);
          interval = null;
        }
        if (timeout) {
          clearTimeout(timeout);
          timeout = null;
        }
        if (newWindow) {
          newWindow.close();
          newWindow = null;
        }
        ackChannel?.close();
      };

      const MAX_POLL_TIME = 5 * 60 * 1000;
      timeout = setTimeout(() => {
        safeLocalStringStorage.removeItem(storedResultKey);
        safeLocalStringStorage.removeItem(storedRequestKey);
        cleanup();
        reject(new Error('Message signing timeout'));
      }, MAX_POLL_TIME);

      interval = setInterval(() => {
        const currentQueue = transactionsQueueRef.current;
        const storedResult = safeLocalStringStorage.getItem(storedResultKey);
        let parsedStoredResult: any = null;
        try {
          parsedStoredResult = storedResult ? JSON.parse(storedResult) : null;
        } catch {
          safeLocalStringStorage.removeItem(storedResultKey);
        }
        const queueEntry = parsedStoredResult ?? currentQueue[uniqueId];
        if (!queueEntry) return;

        if (queueEntry.status === 'cancelled') {
          ackChannel?.postMessage({ id: uniqueId, status: 'cancelled' });
          safeLocalStringStorage.removeItem(storedResultKey);
          safeLocalStringStorage.removeItem(storedRequestKey);
          cleanup();
          const newQueue = { ...currentQueue };
          delete newQueue[uniqueId];
          setTransactionsQueue(newQueue);
          reject(new Error('Message signing cancelled'));
          return;
        }

        if (queueEntry.status === 'completed') {
          const signature = queueEntry.signature?.trim();
          ackChannel?.postMessage({ id: uniqueId, status: 'completed' });
          safeLocalStringStorage.removeItem(storedResultKey);
          safeLocalStringStorage.removeItem(storedRequestKey);
          cleanup();
          const newQueue = { ...currentQueue };
          delete newQueue[uniqueId];
          setTransactionsQueue(newQueue);
          if (!signature) {
            reject(new Error('Wallet did not return a signature'));
            return;
          }
          resolve(signature);
        }
      }, 500);
    });
  }, [setTransactionsQueue]);

  /**
   * Builds the existing delegated (deep-link + relay) signing account object —
   * UNCHANGED behavior, only extracted into its own callback so `makeSigner`
   * (see above) can choose between this and the inline in-page signer without
   * altering this logic.
   */
  const createDelegatedSignerAccount = useCallback((address: string) => ({
    address,
    signTransaction(
      tx: Encoded.Transaction,
      options?: { innerTx?: boolean },
    ): Promise<Encoded.Transaction> {
      const uniqueId = createSignRequestId();
      const { networkId } = activeNetwork;
      const currentUrl = new URL(window.location.href);
      currentUrl.searchParams.delete('transaction');
      currentUrl.searchParams.delete('status');
      const successUrl = new URL(`/tx-queue/${uniqueId}`, currentUrl.origin);
      successUrl.searchParams.set('transaction', '{transaction}');
      successUrl.searchParams.set('status', 'completed');
      successUrl.searchParams.set('relay', 'transaction');
      successUrl.searchParams.set('networkId', networkId);
      successUrl.searchParams.set('returnUrl', `${currentUrl.pathname}${currentUrl.search}`);
      const cancelUrl = new URL(`/tx-queue/${uniqueId}`, currentUrl.origin);
      cancelUrl.searchParams.set('status', 'cancelled');
      cancelUrl.searchParams.set('networkId', networkId);
      cancelUrl.searchParams.set('relay', 'transaction');
      const request = {
        type: 'sign-transaction' as const,
        transaction: tx,
        networkId,
        innerTx: options?.innerTx === true ? 'true' : undefined,
        'replace-caller': 'true',
        'x-success': decodeURI(successUrl.href),
        'x-cancel': decodeURI(cancelUrl.href),
      };
      setTransactionsQueue((prev) => ({
        ...prev,
        [uniqueId]: { status: 'pending', tx, signUrl: createDeepLinkUrl(request).toString() },
      }));

      return new Promise((resolve, reject) => {
        let newWindow: Window | null = null;
        let started = false;
        let settled = false;
        let interval: ReturnType<typeof setInterval> | undefined;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const ackChannel = createQueueChannel(TX_QUEUE_ACK_CHANNEL);
        const relayController = new AbortController();
        delegatedRequestsRef.current.add(relayController);
        const storedResultKey = `${TX_QUEUE_RESULT_PREFIX}${uniqueId}`;
        markSignRequestPending(uniqueId);

        const cleanup = () => {
          settled = true;
          clearInterval(interval);
          clearTimeout(timeout);
          clearSignRequestPending(uniqueId);
          safeLocalStringStorage.removeItem(storedResultKey);
          setTransactionsQueue((prev) => {
            const next = { ...prev };
            delete next[uniqueId];
            return next;
          });
          delegatedRequestsRef.current.delete(relayController);
          relayController.abort();
          try { ackChannel?.close(); } catch { /* Optional browser transport. */ }
          try { newWindow?.close(); } catch { /* The wallet may have detached its window. */ }
        };
        const cancel = (message: string) => {
          if (settled) return;
          cleanup();
          reject(new Error(message));
        };
        const isCurrent = () => activeAccountRef.current === address
          && networkIdRef.current === networkId;
        const accept = (result: { status: string; transaction?: string }) => {
          if (settled || !started) throw new Error('This wallet request is no longer waiting.');
          if (!isCurrent()) {
            cancel('Wallet account or network changed. Nothing was sent.');
            return;
          }
          if (result.status === 'cancelled') {
            postQueueMessage(ackChannel, { id: uniqueId, status: 'cancelled' });
            cancel('Transaction cancelled');
            return;
          }
          const signed = validateTransactionResponse(result.transaction ?? '', tx, address, networkId, options?.innerTx === true);
          postQueueMessage(ackChannel, { id: uniqueId, status: 'completed' });
          cleanup();
          // The caller still validates/journals/submits and verifies mined execution.
          resolve(signed);
        };
        const recover = (value: unknown) => {
          const result = readTransactionResponse(value);
          if (!result || result.id !== uniqueId || result.networkId !== networkId) {
            throw new Error('This response belongs to a different wallet request.');
          }
          accept(result);
        };
        function onMessage(event: MessageEvent) {
          if (settled || !started || event.origin !== window.location.origin
            || !newWindow || event.source !== newWindow) return;
          try {
            recover(event.data);
            (event.source as Window).postMessage({ type: TX_QUEUE_ACK_MESSAGE, id: uniqueId }, event.origin);
          } catch { /* Invalid or unrelated messages must not settle a request. */ }
        }
        function poll() {
          if (settled || !started) return;
          if (!isCurrent()) {
            cancel('Wallet account or network changed. Nothing was sent.');
            return;
          }
          const stored = safeLocalStringStorage.getItem(storedResultKey);
          let result = transactionsQueueRef.current[uniqueId];
          try { if (stored) result = JSON.parse(stored); } catch {
            safeLocalStringStorage.removeItem(storedResultKey);
          }
          // Pending entries do not disable polling; a response may arrive at any time.
          if (result?.status !== 'completed' && result?.status !== 'cancelled') return;
          try { accept(result); } catch (error) {
            cancel(error instanceof Error ? error.message : 'Invalid wallet response');
          }
        }
        relayController.signal.addEventListener('abort', () => cancel('Wallet request ended. Nothing was sent.'), { once: true });
        window.addEventListener('message', onMessage, { signal: relayController.signal });
        document.addEventListener('visibilitychange', poll, { signal: relayController.signal });
        interval = setInterval(poll, 500);
        timeout = setTimeout(() => cancel('Transaction polling timeout'), 5 * 60 * 1000);
        openModal({
          name: 'transaction-confirm',
          props: {
            transaction: tx,
            requestId: uniqueId,
            settledSignal: relayController.signal,
            onRecover: recover,
            onConfirm: () => {
              if (settled || started) return;
              if (!isCurrent()) {
                cancel('Wallet account or network changed. Nothing was sent.');
                return;
              }
              started = true;
              newWindow = openDeepLink({
                ...request,
                target: '_blank',
                windowFeatures: 'name=Superhero Wallet,width=362,height=594,toolbar=false,location=false,menubar=false,popup',
              });
            },
            onCancel: () => cancel('Transaction cancelled'),
          },
        });
      });
    },
    signMessage,
  } as any), [activeNetwork, setTransactionsQueue, openModal, signMessage]);

  const addStaticAccount = useCallback(async (address: string) => {
    // should wait till staticAeSdk is initialized
    await new Promise((resolve) => {
      const interval = setInterval(() => {
        if (staticAeSdkRef.current) {
          clearInterval(interval);
          resolve(true);
        }
      }, 100);
    });

    setActiveAccount(address);
    staticAeSdkRef.current.addAccount(
      makeSigner(address, createDelegatedSignerAccount, activeNetwork.networkId) as any,
      { select: true },
    );
  }, [setActiveAccount, createDelegatedSignerAccount, activeNetwork.networkId]);

  const initSdk = useCallback(async () => {
    // Prevent re-initialization if already initialized
    if (sdkInitialized && aeSdkRef.current && staticAeSdkRef.current) {
      return;
    }

    const aeSdkInstance = new AeSdkAepp({
      name: 'Superhero',
      nodes,
      ttl: 10000,
      onCompiler: new CompilerHttp(CURRENT_NETWORK.compilerUrl),
      onAddressChange: (a: any) => {
        const newAddress = Object.keys(a.current || {})[0] as any;

        // Only update if there's an actual change
        if (newAddress && newAddress !== activeAccountRef.current) {
          setActiveAccount(newAddress);
          setAccounts([newAddress]);
        }
      },
      onDisconnect: () => {
        // Clear persisted wallet state to prevent auto-reconnect attempts with stale data
        setWalletInfo(undefined);
        setActiveAccount(undefined);
        setAccounts([]);
      },
    });

    const staticAeSdkInstance = new AeSdk({
      ttl: 10000,
      nodes,
      onCompiler: new CompilerHttp(CURRENT_NETWORK.compilerUrl),
    });

    aeSdkRef.current = aeSdkInstance;
    staticAeSdkRef.current = staticAeSdkInstance;

    // If there's a persisted active account, add it as static (read-only) account
    if (activeAccount) {
      await addStaticAccount(activeAccount);
    }

    // Clear any existing interval before creating a new one
    if (generationPollIntervalRef.current) {
      clearInterval(generationPollIntervalRef.current);
    }

    // Poll for current block height every 30 seconds
    generationPollIntervalRef.current = setInterval(() => {
      getCurrentGeneration(aeSdkInstance);
    }, 30000);

    // Get initial block height
    getCurrentGeneration(aeSdkInstance);

    setSdkInitialized(true);

    // Connect to WebSocket for real-time updates (empty URL would make socket.io use page origin)
    WebSocketClient.disconnect();
    WebSocketClient.connect();
  }, [
    sdkInitialized,
    activeAccount,
    getCurrentGeneration,
    setActiveAccount,
    setWalletInfo,
    addStaticAccount,
  ]);

  const scanForAccounts = useCallback(async () => {
    // eslint-disable-next-line no-underscore-dangle
    const accountsCurrent = aeSdkRef.current?._accounts?.current || {};
    const currentAddress = Object.keys(accountsCurrent)[0] as any;

    setAccounts(currentAddress ? [currentAddress] : []);
    setActiveAccount(currentAddress);
    return currentAddress as string | undefined;
  }, [setAccounts, setActiveAccount]);

  const contextValue = useMemo(() => ({
    aeSdk: aeSdkRef.current,
    staticAeSdk: staticAeSdkRef.current,
    sdkInitialized,
    activeAccount,
    currentBlockHeight,
    activeNetwork,
    accounts,
    setActiveAccount,
    setAccounts,
    getCurrentGeneration,
    addStaticAccount,
    signMessage,
    setActiveNetwork,
    setTransactionsQueue,
    initSdk,
    scanForAccounts,
    nodes,
  }), [
    sdkInitialized,
    activeAccount,
    currentBlockHeight,
    activeNetwork,
    accounts,
    getCurrentGeneration,
    initSdk,
    scanForAccounts,
    signMessage,
    setActiveAccount,
    setAccounts,
    addStaticAccount,
    setActiveNetwork,
    setTransactionsQueue,
  ]);

  return (
    <AeSdkContext.Provider value={contextValue}>
      {children}
      {/* Mounted app-wide (not inside a wallet screen) because a signature can be
          requested from anywhere; the signer fails closed if it is absent. It
          only ever renders anything once the inline signer requests an unlock,
          which only happens in standalone mode — inert in a plain browser tab. */}
      <Suspense fallback={null}>
        <WalletSignPrompt />
      </Suspense>
    </AeSdkContext.Provider>
  );
};
