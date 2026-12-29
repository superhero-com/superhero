import WebSocketClient from '@/libs/WebSocketClient';
import type { TradeConfirmation } from '@/features/trending/libs/submittedTokenOrder';
import { createInlineSdkAccount } from '@/features/wallet/inline-sdk-account';
import { postDigest, PostSignatureError } from '@/features/social/utils/postDigest';
import { useToast } from '@/components/ToastProvider';
import { bindQuickWallet, stopQuickApprovals } from '@/features/wallet/quick-approval';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { requestUnlock } from '@/features/wallet/unlock-broker';
import { createIndexedDbVaultStore } from '@/features/wallet/vault-store';
import {
  type AccountBase, AeSdk, type AeSdkAepp, CompilerHttp, Encoded, hashMessage, Node,
} from '@aeternity/aepp-sdk';
import { useAtom, useStore } from 'jotai';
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
import { reconnectWalletAtom, walletInfoAtom, walletNotFoundAtom } from '../atoms/walletAtoms';
import { useModal } from '../hooks/useModal';
import {
  buildAddressLinkMessage,
  invalidLinkRequest,
  isAddressLinkMessage,
} from '../utils/addressLinkMessage';
import { CURRENT_NETWORK, IS_IN_WALLET, IS_MOBILE } from '../utils/constants';
import { AccountChangedError } from '../utils/pinSigner';
import {
  normalizeLinkSignature,
  type SignAddressLinkFn,
  type SignMessageFn,
  verifyLinkMessageSignature,
} from '../utils/signLinkMessage';
import { safeLocalStringStorage } from '../utils/jotaiSafeLocalStorage';
import { requireSameSender, SenderCheckedAepp } from '../utils/transactionSender';
import { INetwork } from '../utils/types';
import { createDeepLinkUrl, openDeepLink } from '../utils/url';
import { WalletNotConnectedError } from '../utils/walletNotConnectedError';

type TxQueueEntry = {
  status: string;
  signUrl: string;
  tx?: Encoded.Transaction;
  transaction?: Encoded.Transaction;
  message?: string;
  signature?: string;
};

/** How long a tab waits for the wallet's answer to a delegated signing request. */
const TX_QUEUE_POLL_LIMIT_MS = 5 * 60 * 1000;

/**
 * Drops wallet answers that no tab is still waiting for, signed transactions included. Swept by
 * age, not on a missing acknowledgement: Android can deliver the answer to a temporary tab while
 * the requesting one is still polling.
 */
function sweepUncollectedTxQueueResults(now = Date.now()) {
  let keys: string[];
  try {
    keys = Object.keys(localStorage).filter((key) => key.startsWith(TX_QUEUE_RESULT_PREFIX));
  } catch {
    return;
  }
  keys.forEach((key) => {
    let storedAt: unknown;
    try {
      ({ storedAt } = JSON.parse(safeLocalStringStorage.getItem(key) ?? 'null') ?? {});
    } catch {
      // Unreadable, so no tab can collect it either.
    }
    if (typeof storedAt !== 'number' || now - storedAt > TX_QUEUE_POLL_LIMIT_MS) {
      safeLocalStringStorage.removeItem(key);
    }
  });
}

type SigningOptions = {
  innerTx?: boolean; tradeConfirmation?: TradeConfirmation; signal?: AbortSignal;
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
  signMessage: SignMessageFn,
  signAddressLink: SignAddressLinkFn,
  signPost: (post: { content: string; media: string[] }, address: string) => Promise<string>,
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
 * The inline account asks for confirmation and verification by default.
 * Only explicitly authorized, budgeted actions can use the quick signing worker.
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
  return inlineAccount(address, index).signMessage(message).then(normalizeLinkSignature);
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
  const fetchingGeneration = useRef(false);
  const { openModal, closeModal } = useModal();
  const store = useStore();

  const { push } = useToast();
  useEffect(() => {
    if (!activeAccount) return undefined;
    const isCurrent = () => store.get(activeAccountAtom) === activeAccount;
    const revoke = bindQuickWallet({
      address: activeAccount,
      networkId: activeNetwork.networkId,
      isCurrent,
      onUnavailable: () => push('Quick approvals couldn’t start. You’ll still be asked to sign.'),
    });
    const unsubscribe = store.sub(activeAccountAtom, () => {
      if (!isCurrent()) stopQuickApprovals();
    });
    return () => { unsubscribe(); revoke(); };
  }, [activeAccount, activeNetwork.networkId, store, push]);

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

  useEffect(() => {
    sweepUncollectedTxQueueResults();
  }, []);

  const getCurrentGeneration = useCallback(async () => {
    const sdk = aeSdkRef.current;
    if (!sdk || fetchingGeneration.current) return;
    fetchingGeneration.current = true;
    try {
      const { keyBlock } = await sdk.getCurrentGeneration();
      if (sdk === aeSdkRef.current) setCurrentBlockHeight(keyBlock.height);
    } catch {
      // Keep the last known height when the node is unavailable. The next
      // visible poll will retry, including after an offline chat session.
    } finally {
      fetchingGeneration.current = false;
    }
  }, []);

  useEffect(() => {
    if (!sdkInitialized) return undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    const onVisibilityChange = () => {
      clearInterval(interval);
      if (document.hidden) return;
      getCurrentGeneration();
      interval = setInterval(getCurrentGeneration, 30_000);
    };
    onVisibilityChange();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearInterval(interval);
    };
  }, [sdkInitialized, getCurrentGeneration]);

  /**
   * Whether an extension, or the wallet hosting this page, signs for the app rather than a link.
   * A saved session counts until this page finds no wallet to take it back.
   */
  const usesExtension = useCallback(() => (
    IS_IN_WALLET || !!aeSdkRef.current?.rpcClient
    || (!!store.get(walletInfoAtom) && !store.get(walletNotFoundAtom))
  ), [store]);

  /**
   * Waits for a saved extension session, which a page reload interrupts, before it has to sign as
   * `address`. Resolves to whether the extension shares an account, and throws if the session ended
   * or the app moved to another account meanwhile: whoever signs instead would be asked for an
   * action that was left.
   */
  const connectExtension = useCallback(async (address: string): Promise<boolean> => {
    const sharesAccount = () => !!aeSdkRef.current?.addresses().length;
    if (sharesAccount()) return true;
    if (!store.get(walletInfoAtom)) return false;
    await store.get(reconnectWalletAtom).reconnect();
    const active = store.get(activeAccountAtom);
    if (active !== address) {
      // A connected wallet can have no account selected.
      throw active || sharesAccount() ? new AccountChangedError() : new WalletNotConnectedError();
    }
    return sharesAccount();
  }, [store]);

  const requestSignature = useCallback(async (
    message: string,
    address: string,
    // `digest`: sign these bytes, which are not text. `message` is then their hex form.
    options?: { request?: MessageSignRequest; digest?: Uint8Array },
  ): Promise<unknown> => {
    // Inline accounts live on the static sdk, not the AeSdkAepp, so the aepp
    // attempt below would fail "not connected" and deep-link out to the installed
    // wallet — from the very device that holds the seed.
    const digest = options?.digest;
    const inline = digest ? null : signMessageInline(address, message);
    if (inline) return inline;

    if (usesExtension()) {
      // No link instead: after the wait a browser may block its window.
      if (!await connectExtension(address)) throw new WalletNotConnectedError();
      const extension = aeSdkRef.current;
      if (extension.addresses()[0] !== address) throw new AccountChangedError();
      try {
        if (digest) {
          // The extension takes messages as text only, so it gets what a message is hashed to.
          // eslint-disable-next-line no-underscore-dangle
          return await extension._resolveAccount(address as Encoded.AccountAddress)
            .unsafeSign(hashMessage(digest as unknown as string));
        }
        return await extension.signMessage(message);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error || '');
        // The wallet's own browser cannot open a link to it.
        if (IS_IN_WALLET || !/not connected|not.*wallet|wallet.*not|no.*wallet/i.test(errorMessage)) {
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
      encoding: digest ? 'hex' : undefined,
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
      const ackChannel = typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(TX_QUEUE_ACK_CHANNEL)
        : null;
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
        encoding: digest ? 'hex' : undefined,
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

      timeout = setTimeout(() => {
        safeLocalStringStorage.removeItem(storedResultKey);
        safeLocalStringStorage.removeItem(storedRequestKey);
        cleanup();
        reject(new Error('Message signing timeout'));
      }, TX_QUEUE_POLL_LIMIT_MS);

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
            reject(new Error('Wallet did not provide a signature'));
            return;
          }
          resolve(signature);
        }
      }, 500);
    });
  }, [connectExtension, setTransactionsQueue, usesExtension]);

  const signAnyMessage = useCallback(async (
    message: string,
    address: string,
    options?: { request?: MessageSignRequest },
  ): Promise<string> => {
    if (store.get(activeAccountAtom) !== address) throw new AccountChangedError();
    const signature = normalizeLinkSignature(await requestSignature(message, address, options));
    // The wallet signs as the account selected in it, which the page cannot see beforehand.
    if (!verifyLinkMessageSignature(address, message, signature)) throw new AccountChangedError();
    return signature;
  }, [requestSignature, store]);

  // The contract accepts raw link and unlink signatures as consent.
  const signMessage = useCallback<SignMessageFn>(async (message, address, options) => {
    if (typeof message !== 'string' || isAddressLinkMessage(message)) {
      throw invalidLinkRequest();
    }
    return signAnyMessage(message, address, options);
  }, [signAnyMessage]);

  /** Signs a post as `post_without_tip_sig` checks it, in a wallet outside this page. */
  const signPost = useCallback(async (
    { content, media }: { content: string; media: string[] },
    address: string,
  ): Promise<string> => {
    if (store.get(activeAccountAtom) !== address) throw new AccountChangedError();
    const digest = postDigest(content, media);
    const signature = normalizeLinkSignature(
      await requestSignature(normalizeLinkSignature(digest), address, { digest }),
    );
    // A wallet that signed the hex text instead of the bytes, or as another account.
    if (!verifyLinkMessageSignature(address, digest as unknown as string, signature)) {
      throw new PostSignatureError();
    }
    return signature;
  }, [requestSignature, store]);

  const signAddressLink = useCallback<SignAddressLinkFn>(async (intent, address, options) => {
    const message = buildAddressLinkMessage(intent);
    const request = options?.request && { ...options.request, message };
    return signAnyMessage(message, address, { request });
  }, [signAnyMessage]);

  /** Builds the account that signs in the wallet app or the web wallet (deep link + relay). */
  const createLinkSignerAccount = useCallback((address: string) => ({
    address,
    signTransaction(
      tx: Encoded.Transaction,
      options?: SigningOptions,
    ): Promise<Encoded.Transaction> {
      const signal = options?.signal;
      if (signal?.aborted) return Promise.reject(signal.reason);
      const uniqueId = Math.random().toString(36).substring(7);
      const currentUrl = new URL(window.location.href);
      // reset url
      currentUrl.searchParams.delete('transaction');
      currentUrl.searchParams.delete('status');

      const currentDomain = currentUrl.origin;

      // append transaction parameter for success case
      // const successUrl = new URL(currentUrl.href);
      const successUrl = new URL(`${currentDomain}/tx-queue/${uniqueId}`);
      successUrl.searchParams.set('transaction', '{transaction}');
      successUrl.searchParams.set('status', 'completed');

      // append transaction parameter for failed case
      const cancelUrl = new URL(`${currentDomain}/tx-queue/${uniqueId}`);
      cancelUrl.searchParams.set('status', 'cancelled');

      const signUrl: any = createDeepLinkUrl({
        type: 'sign-transaction',
        transaction: tx,
        networkId: activeNetwork.networkId,
        innerTx: options?.innerTx === true ? 'true' : undefined,
        // decode these urls because they will be encoded again
        'x-success': decodeURI(successUrl.href),
        'x-cancel': decodeURI(cancelUrl.href),
      });

      setTransactionsQueue((prev) => ({
        ...prev,
        [uniqueId]: {
          status: 'pending',
          tx,
          signUrl,
        },
      }));

      return new Promise<Encoded.Transaction>((resolve, reject) => {
        let newWindow: Window | null = null;
        const ackChannel = typeof BroadcastChannel !== 'undefined'
          ? new BroadcastChannel(TX_QUEUE_ACK_CHANNEL)
          : null;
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
        let isCleanedUp = false;
        let unloadHandler: (() => void) | null = null;
        let onAbort: (() => void) | null = null;
        const storedResultKey = `${TX_QUEUE_RESULT_PREFIX}${uniqueId}`;

        // Cleanup function to prevent memory leaks
        const cleanup = () => {
          if (isCleanedUp) return;
          isCleanedUp = true;

          if (onAbort) signal?.removeEventListener('abort', onAbort);
          if (interval) {
            clearInterval(interval);
            interval = null;
          }
          if (timeout) {
            clearTimeout(timeout);
            timeout = null;
          }
          if (unloadHandler && typeof window !== 'undefined') {
            window.removeEventListener('beforeunload', unloadHandler);
            unloadHandler = null;
          }
          if (newWindow) {
            newWindow.close();
            newWindow = null;
          }
          ackChannel?.close();
        };

        const cancelRequest = (reason: unknown) => {
          cleanup();
          setTransactionsQueue((queue) => {
            if (!(uniqueId in queue)) return queue;
            const next = { ...queue };
            delete next[uniqueId];
            return next;
          });
          reject(reason);
        };

        const modalKey = openModal({
          name: 'transaction-confirm',
          props: {
            transaction: tx,
            tradeConfirmation: options?.tradeConfirmation,
            onConfirm: () => {
              /**
               * By setting a name and width/height,
               * the extension is forced to open in a new window
               */
              newWindow = openDeepLink({
                type: 'sign-transaction',
                transaction: tx,
                networkId: activeNetwork.networkId,
                innerTx: options?.innerTx === true ? 'true' : undefined,
                'x-success': decodeURI(successUrl.href),
                'x-cancel': decodeURI(cancelUrl.href),
                target: '_blank',
                windowFeatures,
              }, signal);
            },
            onCancel: () => cancelRequest(new Error('Transaction cancelled')),
          },
        });

        const withdraw = (reason: unknown) => {
          safeLocalStringStorage.removeItem(storedResultKey);
          closeModal(modalKey);
          cancelRequest(reason);
        };
        onAbort = () => withdraw(signal?.reason);
        signal?.addEventListener('abort', onAbort, { once: true });
        timeout = setTimeout(
          () => withdraw(new Error('Transaction polling timeout')),
          TX_QUEUE_POLL_LIMIT_MS,
        );

        // Handle page unload to cleanup interval
        if (typeof window !== 'undefined' && !IS_MOBILE) {
          unloadHandler = () => {
            cleanup();
          };
          window.addEventListener('beforeunload', unloadHandler);
        }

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

          if (queueEntry) {
            if (queueEntry.status === 'cancelled') {
              ackChannel?.postMessage({ id: uniqueId, status: 'cancelled' });
              safeLocalStringStorage.removeItem(storedResultKey);
              cleanup();
              reject(new Error('Transaction cancelled'));
              // delete transaction from queue
              const newQueue = { ...currentQueue };
              delete newQueue[uniqueId];
              setTransactionsQueue(newQueue);
              return;
            }

            if (
              queueEntry.status === 'completed'
            ) {
              const signedTx = queueEntry.transaction;
              if (!signedTx || typeof signedTx !== 'string' || !signedTx.startsWith('tx_')) {
                safeLocalStringStorage.removeItem(storedResultKey);
                cleanup();
                // delete transaction from queue
                const newQueue = { ...currentQueue };
                delete newQueue[uniqueId];
                setTransactionsQueue(newQueue);
                reject(new Error('Wallet did not provide a signed transaction'));
                return;
              }
              ackChannel?.postMessage({ id: uniqueId, status: 'completed' });
              safeLocalStringStorage.removeItem(storedResultKey);
              cleanup();
              resolve(signedTx as Encoded.Transaction);
              // delete transaction from queue
              const newQueue = { ...currentQueue };
              delete newQueue[uniqueId];
              setTransactionsQueue(newQueue);
            }
          }
        }, 500);
      }).then((signedTx) => requireSameSender(tx, signedTx));
    },
    signMessage: (message: string) => signMessage(message, address),
  }), [activeNetwork.networkId, setTransactionsQueue, openModal, closeModal, signMessage]);

  /**
   * Builds the signing account of a wallet outside this page: its extension signs, once back after
   * a page reload, and a link does without one. `makeSigner` (see above) chooses between this and
   * the inline in-page signer.
   */
  const createDelegatedSignerAccount = useCallback((address: string) => {
    const linkSigner = createLinkSignerAccount(address);
    // Kept, so that a paid name claim finishes as this account after the wallet moved to another.
    let extensionSigner: AccountBase | undefined;
    return {
      ...linkSigner,
      async signTransaction(tx: Encoded.Transaction, options?: SigningOptions) {
        if (usesExtension()) {
          const connected = await connectExtension(address);
          options?.signal?.throwIfAborted();
          if (connected) {
            const signer = address as Encoded.AccountAddress;
            const extension = aeSdkRef.current;
            if (extension.addresses().includes(signer)) {
              // eslint-disable-next-line no-underscore-dangle
              extensionSigner ??= extension._resolveAccount(signer);
            }
            if (extensionSigner) {
              return extensionSigner
                .signTransaction(tx, { ...options, networkId: activeNetwork.networkId });
            }
          }
          // The wallet's own browser cannot open a link to it.
          if (IS_IN_WALLET) {
            throw connected ? new AccountChangedError() : new WalletNotConnectedError();
          }
        }
        return linkSigner.signTransaction(tx, options);
      },
    };
  }, [activeNetwork.networkId, connectExtension, createLinkSignerAccount, usesExtension]);

  const addStaticAccount = useCallback(async (address: string) => {
    if (!staticAeSdkRef.current) {
      await new Promise<void>((resolve) => {
        const interval = setInterval(() => {
          if (staticAeSdkRef.current) {
            clearInterval(interval);
            resolve();
          }
        }, 100);
      });
    }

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

    const aeSdkInstance = new SenderCheckedAepp({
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

    setSdkInitialized(true);

    // Connect to WebSocket for real-time updates (empty URL would make socket.io use page origin)
    WebSocketClient.disconnect();
    WebSocketClient.connect();
  }, [
    sdkInitialized,
    activeAccount,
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
    signAddressLink,
    signPost,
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
    signAddressLink,
    signPost,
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
