import { Buffer } from 'node:buffer';
import { AccountMemory, type Encoded } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, renderHook, screen,
} from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { useContext, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { FakeBroadcastChannel, listenOn } from '@/__tests__/helpers/fakeBroadcastChannel';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import {
  TX_QUEUE_ACK_CHANNEL, TX_QUEUE_REQUEST_PREFIX, TX_QUEUE_RESULT_PREFIX, transactionsQueueAtom,
} from '@/atoms/txQueueAtoms';
import ModalProvider from '@/components/ModalProvider';
import TransactionConfirmModal from '@/components/modals/TransactionConfirmModal';
import { AeSdkContext, AeSdkProvider } from '@/context/AeSdkProvider';
import { deriveSigner } from '@/features/wallet/derivation';
import type { TradeConfirmation } from '@/features/trending/libs/submittedTokenOrder';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useProfile } from '@/hooks/useProfile';
import type { AddressLinkIntent } from '@/utils/addressLinkMessage';
import { CURRENT_NETWORK } from '@/utils/constants';
import { AccountChangedError } from '@/utils/pinSigner';
import TxQueue from '@/views/TxQueue';

/**
 * An address this device holds no key for signs through the delegated relay: the app opens the
 * wallet with a `/tx-queue/:id` callback, the wallet redirects there, and that page hands the
 * result back to the waiting app tab. This drives the whole round trip with the real provider,
 * confirm modal and callback page; only the network-facing SDK objects and the browser windows
 * are stood in for.
 */
vi.mock('@/libs/WebSocketClient', () => ({
  default: { connect: vi.fn(), disconnect: vi.fn() },
}));

vi.mock('@/features/wallet/components/WalletSignPrompt', () => ({ default: () => null }));

const device = vi.hoisted(() => ({ mobile: false }));
vi.mock('@/utils/constants', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/constants')>(),
  get IS_MOBILE() { return device.mobile; },
}));

// The BIP39 test mnemonic's first account, as in derivation.goldenvector.test.ts.
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
const INLINE_ADDRESS = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';
const inlineSignMessage = vi.fn(
  (message: string) => deriveSigner(MNEMONIC, 0).signMessage(message),
);

vi.mock('@/features/wallet/manifest-store', () => ({
  indexForAddress: (address: string) => (address === INLINE_ADDRESS ? 3 : null),
}));

vi.mock('@/features/wallet/inline-sdk-account', () => ({
  createInlineSdkAccount: () => ({ signMessage: inlineSignMessage }),
}));

vi.mock('@aeternity/aepp-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aeternity/aepp-sdk')>();
  class OfflineSdk {
    accounts: Record<string, unknown> = {};

    selectedAddress?: string;

    // eslint-disable-next-line class-methods-use-this
    getCurrentGeneration = () => new Promise(() => {});

    addAccount(account: { address: string }, { select = false } = {}) {
      this.accounts[account.address] = account;
      if (select) this.selectedAddress = account.address;
    }

    addresses() {
      return Object.keys(this.accounts);
    }
  }
  return { ...actual, AeSdk: OfflineSdk, AeSdkAepp: OfflineSdk };
});

const ADDRESS = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';
const INVALID_LINK_REQUEST = 'This link request was not signed because it was unexpected.';
const NON_STRING_CHALLENGES = [
  { message: Array.from(new TextEncoder().encode('link:')) },
  { message: { challenge: 'authenticate' } },
  { message: null },
  { message: 42 },
];
// A spend from ADDRESS, the same one signed, and one a wallet signed as another account instead.
const UNSIGNED_TX = 'tx_+FEMAaEB915T9XgiInpYtGMJXW2rZXyrgEV0vmLeC+H5UnnQkDehAQcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHAYYSMJzlQAAAAYDRCs0A';
const SIGNED_TX = 'tx_+JsLAfhCuEAhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhISEhuFP4UQwBoQH3XlP1eCIieli0YwldbatlfKuARXS+Yt4L4flSedCQN6EBBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcBhhIwnOVAAAABgIp/HTo=';
const SIGNED_BY_ANOTHER = 'tx_+JsLAfhCuEABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBuFP4UQwBoQEHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHB6EBBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcBhhIwnOVAAAABgCn8ocw=';
const POLL_MS = 500;
const SIGNING_TIMEOUT_MS = 5 * 60 * 1000;

const signatureOf = async (
  account: { signMessage: (message: string) => Promise<Uint8Array> },
  message: string,
) => Buffer.from(await account.signMessage(message)).toString('hex');

type Outcome<T> = { status: 'pending' | 'fulfilled' | 'rejected'; value?: T; reason?: string };

/** Tracks a promise without leaving its rejection unhandled while the test drives the clock. */
const watch = <T, >(promise: Promise<T>): Outcome<T> => {
  const outcome: Outcome<T> = { status: 'pending' };
  promise.then(
    (value) => Object.assign(outcome, { status: 'fulfilled', value }),
    (error: Error) => Object.assign(outcome, { status: 'rejected', reason: error.message }),
  );
  return outcome;
};

const advance = (ms: number) => act(async () => {
  await vi.advanceTimersByTimeAsync(ms);
});

let appSdk: NonNullable<React.ContextType<typeof AeSdkContext>>;
const CaptureSdk = () => {
  appSdk = useContext(AeSdkContext);
  return null;
};

const renderAppTab = (store = createStore()) => {
  render(
    <JotaiProvider store={store}>
      <AeSdkProvider>
        <CaptureSdk />
        <ModalProvider registry={{ 'transaction-confirm': TransactionConfirmModal }} />
      </AeSdkProvider>
    </JotaiProvider>,
  );
  return store;
};

type DelegatedAccount = {
  signTransaction: (
    tx: Encoded.Transaction,
    options?: { tradeConfirmation?: TradeConfirmation; signal?: AbortSignal },
  ) => Promise<string>;
  signMessage: (message: string) => Promise<string>;
};

const connectDeepLinkWallet = async (address = ADDRESS): Promise<DelegatedAccount> => {
  await act(async () => {
    await appSdk.initSdk();
  });
  await act(async () => {
    const added = appSdk.addStaticAccount(address);
    await vi.advanceTimersByTimeAsync(100);
    await added;
  });
  return (appSdk.staticAeSdk as unknown as { accounts: Record<string, DelegatedAccount> })
    .accounts[address];
};

/** The wallet page the app opened, carrying the callbacks the wallet redirects to. */
const openedWalletPage = () => new URL(String(vi.mocked(window.open).mock.calls[0][0]));

const requestIdOf = (callbackUrl: string) => new URL(callbackUrl).pathname.split('/').pop();

/** Lands on a wallet callback in a tab of its own, which shares only localStorage with the app. */
const renderWalletCallback = (callbackUrl: string) => {
  const { pathname, search } = new URL(callbackUrl);
  render(
    <JotaiProvider store={createStore()}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[`${pathname}${search}`]}>
          <Routes>
            <Route path="/tx-queue/:id" element={<TxQueue />} />
            <Route path="/" element={<p>app home</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </JotaiProvider>,
  );
};

describe('AeSdkProvider signing', () => {
  let popup: { close: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.useFakeTimers();
    FakeBroadcastChannel.reset();
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    // The SDK checks Node buffers against Uint8Array, which jsdom supplies from another realm.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
    popup = { close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    // jsdom tears the whole window down on close(); a real tab the script did not open stays.
    vi.spyOn(window, 'close').mockImplementation(() => {});
  });

  it('keeps the selected static signer when another SDK consumer mounts', async () => {
    const store = renderAppTab();
    const signer = await connectDeepLinkWallet();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <JotaiProvider store={store}>
        <AeSdkContext.Provider value={appSdk}>{children}</AeSdkContext.Provider>
      </JotaiProvider>
    );
    renderHook(useAeSdk, { wrapper });
    await advance(100);
    expect(appSdk.staticAeSdk.accounts[ADDRESS]).toBe(signer);
  });

  describe('signTransaction', () => {
    const startSigning = async () => {
      const store = renderAppTab();
      const account = await connectDeepLinkWallet();
      let signing!: Outcome<string>;
      act(() => {
        signing = watch(account.signTransaction(UNSIGNED_TX));
      });
      return { store, signing };
    };

    it('hands the transaction to the wallet and resolves with the one it signed', async () => {
      const { store, signing } = await startSigning();
      const acks = listenOn(TX_QUEUE_ACK_CHANNEL);

      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const walletPage = openedWalletPage();
      expect(walletPage.pathname).toBe('/sign-transaction');
      expect(walletPage.searchParams.get('transaction')).toBe(UNSIGNED_TX);
      expect(walletPage.searchParams.get('networkId')).toBe(CURRENT_NETWORK.networkId);
      // It would let the wallet put another account in as the sender.
      expect(walletPage.searchParams.has('replace-caller')).toBe(false);

      // Wallets substitute the placeholder verbatim, so the '+' of the signed tx arrives unencoded.
      const successUrl = walletPage.searchParams.get('x-success')!;
      const id = requestIdOf(successUrl);
      renderWalletCallback(successUrl.replace('{transaction}', SIGNED_TX));
      await advance(POLL_MS);

      expect(signing).toEqual({ status: 'fulfilled', value: SIGNED_TX });
      expect(acks).toEqual([{ id, status: 'completed' }]);
      expect(popup.close).toHaveBeenCalled();
      expect(store.get(transactionsQueueAtom)).toEqual({});
      expect(localStorage.getItem(`${TX_QUEUE_RESULT_PREFIX}${id}`)).toBeNull();
      // The acknowledgement lets the callback page leave without waiting out its fallback delay.
      expect(screen.getByText('app home')).toBeInTheDocument();
    });

    it('refuses a transaction the wallet signed as another account', async () => {
      const { store, signing } = await startSigning();

      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const successUrl = openedWalletPage().searchParams.get('x-success')!;
      renderWalletCallback(successUrl.replace('{transaction}', SIGNED_BY_ANOTHER));
      await advance(POLL_MS);

      expect(signing).toEqual({
        status: 'rejected', reason: new AccountChangedError().message,
      });
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });

    it('rejects when the user cancels in the wallet', async () => {
      const { store, signing } = await startSigning();
      const acks = listenOn(TX_QUEUE_ACK_CHANNEL);

      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const cancelUrl = openedWalletPage().searchParams.get('x-cancel')!;
      renderWalletCallback(cancelUrl);
      await advance(POLL_MS);

      expect(signing).toEqual({ status: 'rejected', reason: 'Transaction cancelled' });
      expect(acks).toEqual([{ id: requestIdOf(cancelUrl), status: 'cancelled' }]);
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });

    it('forwards the trade commitment with its own signing request', async () => {
      renderAppTab();
      const account = await connectDeepLinkWallet();
      let signing!: Outcome<string>;
      act(() => {
        signing = watch(account.signTransaction(UNSIGNED_TX, {
          tradeConfirmation: {
            step: 'buy',
            order: {
              networkId: CURRENT_NETWORK.networkId,
              account: ADDRESS,
              saleAddress: 'ct_sale',
              tokenAddress: 'ct_token',
              tokenName: 'Token',
              symbol: 'TOKEN',
              decimals: 18,
              side: 'buy',
              inputSide: 'pay',
              input: '0.999999999999999999',
              slippage: 0,
              aeLimit: 999999999999999999n,
              quotedAe: 999999999999999999n,
              expectedAe: 999000000000000000n,
              currentPrice: 0n,
              nextPrice: 0n,
              tokenAmount: 100000000000000000000n,
            },
          },
        }));
      });

      expect(screen.getByText('0.999999999999999999 AE')).toBeInTheDocument();
      expect(screen.getByText('100 #TOKEN')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await advance(0);
      expect(signing).toMatchObject({ status: 'rejected', reason: 'Transaction cancelled' });
    });

    it('treats a completed callback that carries no signed transaction as a cancellation', async () => {
      const { signing } = await startSigning();

      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      renderWalletCallback(openedWalletPage().searchParams.get('x-success')!);
      await advance(POLL_MS);

      expect(signing).toEqual({ status: 'rejected', reason: 'Transaction cancelled' });
    });

    it('rejects without opening the wallet when the confirm modal is cancelled', async () => {
      const { store, signing } = await startSigning();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await advance(0);

      expect(signing).toEqual({ status: 'rejected', reason: 'Transaction cancelled' });
      expect(window.open).not.toHaveBeenCalled();
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });

    it.each([
      ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
      // The dialog defers an outside press until its click, so send both halves.
      ['a click outside it', () => {
        fireEvent.pointerDown(document.body);
        fireEvent.click(document.body);
      }],
    ])('rejects when the confirm modal is dismissed with %s', async (_label, dismiss) => {
      const { store, signing } = await startSigning();
      // Radix starts listening for outside clicks a tick after the dialog opens.
      await advance(0);

      dismiss();
      await advance(0);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(signing).toEqual({ status: 'rejected', reason: 'Transaction cancelled' });
      expect(window.open).not.toHaveBeenCalled();
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });

    it.each([false, true])('withdraws the request when its caller gives up (wallet opened: %s)', async (opened) => {
      const store = renderAppTab();
      const account = await connectDeepLinkWallet();
      const caller = new AbortController();
      let signing!: Outcome<string>;
      act(() => {
        signing = watch(account.signTransaction(UNSIGNED_TX, { signal: caller.signal }));
      });
      const [request] = Object.values(store.get(transactionsQueueAtom));
      const successUrl = new URL(request.signUrl).searchParams.get('x-success')!;
      if (opened) fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));

      act(() => caller.abort(new Error('Trade cancelled')));
      await advance(0);
      expect(signing).toEqual({ status: 'rejected', reason: 'Trade cancelled' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(store.get(transactionsQueueAtom)).toEqual({});
      expect(popup.close).toHaveBeenCalledTimes(opened ? 1 : 0);

      renderWalletCallback(successUrl.replace('{transaction}', SIGNED_TX));
      await advance(POLL_MS);
      expect(signing).toEqual({ status: 'rejected', reason: 'Trade cancelled' });
    });

    it('gives up and closes the wallet popup after five minutes without an answer', async () => {
      const { signing } = await startSigning();

      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      await advance(SIGNING_TIMEOUT_MS - 1);
      expect(signing.status).toBe('pending');

      await advance(1);
      expect(signing).toEqual({ status: 'rejected', reason: 'Transaction polling timeout' });
      expect(popup.close).toHaveBeenCalled();
    });

    it('withdraws an unanswered prompt after five minutes', async () => {
      const { store, signing } = await startSigning();
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      await advance(SIGNING_TIMEOUT_MS);
      expect(signing).toEqual({ status: 'rejected', reason: 'Transaction polling timeout' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });

    it('opens no web wallet in the app’s place once a mobile request is withdrawn', async () => {
      device.mobile = true;
      try {
        renderAppTab();
        const account = await connectDeepLinkWallet();
        const caller = new AbortController();
        let signing!: Outcome<string>;
        act(() => {
          signing = watch(account.signTransaction(UNSIGNED_TX, { signal: caller.signal }));
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
        expect(String(vi.mocked(window.open).mock.calls[0][0]))
          .toMatch(/^superhero:\/\/sign-transaction/);

        act(() => caller.abort(new Error('Trade cancelled')));
        await advance(SIGNING_TIMEOUT_MS);
        expect(signing).toEqual({ status: 'rejected', reason: 'Trade cancelled' });
        expect(window.open).toHaveBeenCalledOnce();
      } finally {
        device.mobile = false;
      }
    });

    it('drops wallet answers that waited longer than any tab polls for them', () => {
      const answer = (age: number) => JSON.stringify({
        status: 'completed', transaction: SIGNED_TX, storedAt: Date.now() - age,
      });
      localStorage.setItem(`${TX_QUEUE_RESULT_PREFIX}abandoned`, answer(SIGNING_TIMEOUT_MS + 1));
      localStorage.setItem(`${TX_QUEUE_RESULT_PREFIX}awaited`, answer(SIGNING_TIMEOUT_MS - 1));

      renderAppTab();
      expect(localStorage.getItem(`${TX_QUEUE_RESULT_PREFIX}abandoned`)).toBeNull();
      expect(localStorage.getItem(`${TX_QUEUE_RESULT_PREFIX}awaited`)).not.toBeNull();
      localStorage.removeItem(`${TX_QUEUE_RESULT_PREFIX}awaited`);
    });
  });

  describe('signMessage', () => {
    it('falls back to the wallet and resolves with the signature it returns', async () => {
      const account = AccountMemory.generate();
      const signature = await signatureOf(account, 'Link my X account');
      const store = renderAppTab();
      await connectDeepLinkWallet(account.address);
      const acks = listenOn(TX_QUEUE_ACK_CHANNEL);
      let signing!: Outcome<string>;
      act(() => {
        signing = watch(appSdk.signMessage('Link my X account', account.address));
      });

      const walletPage = openedWalletPage();
      expect(walletPage.pathname).toBe('/sign-message');
      expect(walletPage.searchParams.get('message')).toBe('Link my X account');

      const successUrl = walletPage.searchParams.get('x-success')!;
      renderWalletCallback(successUrl.replace('{signature}', signature));
      await advance(POLL_MS);

      expect(signing).toEqual({ status: 'fulfilled', value: signature });
      expect(acks).toEqual([{ id: requestIdOf(successUrl), status: 'completed' }]);
      expect(popup.close).toHaveBeenCalled();
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });

    describe('without a signature', () => {
      const startSigning = async () => {
        const store = renderAppTab();
        await connectDeepLinkWallet();
        let signing!: Outcome<string>;
        act(() => { signing = watch(appSdk.signMessage('Mute this room', ADDRESS)); });
        return { store, signing, callbacks: openedWalletPage().searchParams };
      };
      const nothingLeft = (store: ReturnType<typeof createStore>) => {
        expect(store.get(transactionsQueueAtom)).toEqual({});
        expect(Object.keys(localStorage).filter((key) => (
          key.startsWith(TX_QUEUE_RESULT_PREFIX) || key.startsWith(TX_QUEUE_REQUEST_PREFIX)
        ))).toEqual([]);
      };

      it('rejects when the user cancels in the wallet', async () => {
        const { store, signing, callbacks } = await startSigning();
        renderWalletCallback(callbacks.get('x-cancel')!);
        await advance(POLL_MS);

        expect(signing).toEqual({ status: 'rejected', reason: 'Message signing cancelled' });
        expect(popup.close).toHaveBeenCalled();
        nothingLeft(store);
      });

      it('takes a callback that carries none as a cancellation', async () => {
        const { store, signing, callbacks } = await startSigning();
        renderWalletCallback(callbacks.get('x-success')!.replace('{signature}', ''));
        await advance(POLL_MS);

        expect(signing).toEqual({ status: 'rejected', reason: 'Message signing cancelled' });
        nothingLeft(store);
      });

      it('rejects a completed answer whose signature is blank', async () => {
        const { store, signing, callbacks } = await startSigning();
        localStorage.setItem(
          `${TX_QUEUE_RESULT_PREFIX}${requestIdOf(callbacks.get('x-success')!)}`,
          JSON.stringify({ status: 'completed', signature: ' ', storedAt: Date.now() }),
        );
        await advance(POLL_MS);

        expect(signing).toEqual({ status: 'rejected', reason: 'Wallet did not provide a signature' });
        nothingLeft(store);
      });

      it('gives up after five minutes without an answer', async () => {
        const { signing } = await startSigning();
        await advance(SIGNING_TIMEOUT_MS - 1);
        expect(signing.status).toBe('pending');

        await advance(1);
        expect(signing).toEqual({ status: 'rejected', reason: 'Message signing timeout' });
        expect(popup.close).toHaveBeenCalled();
      });

      it('keeps waiting after an unreadable answer', async () => {
        const { signing, callbacks } = await startSigning();
        const key = `${TX_QUEUE_RESULT_PREFIX}${requestIdOf(callbacks.get('x-success')!)}`;
        localStorage.setItem(key, '{"status":"comp');
        await advance(POLL_MS);
        expect(signing.status).toBe('pending');
        expect(localStorage.getItem(key)).toBeNull();

        renderWalletCallback(callbacks.get('x-cancel')!);
        await advance(POLL_MS);
        expect(signing.status).toBe('rejected');
      });
    });

    it('refuses the signature of another account selected in the wallet app', async () => {
      const { address } = AccountMemory.generate();
      const signature = await signatureOf(AccountMemory.generate(), 'Mute this room');
      renderAppTab();
      await connectDeepLinkWallet(address);
      let signing!: Outcome<string>;
      act(() => { signing = watch(appSdk.signMessage('Mute this room', address)); });

      const successUrl = openedWalletPage().searchParams.get('x-success')!;
      renderWalletCallback(successUrl.replace('{signature}', signature));
      await advance(POLL_MS);

      expect(signing).toEqual({
        status: 'rejected', reason: new AccountChangedError().message,
      });
    });

    it('opens no wallet to sign for another account than the app is on', async () => {
      renderAppTab();
      await connectDeepLinkWallet();

      await expect(appSdk.signMessage('Mute this room', INLINE_ADDRESS))
        .rejects.toThrow(AccountChangedError);
      expect(window.open).not.toHaveBeenCalled();
      expect(inlineSignMessage).not.toHaveBeenCalled();
    });

    it.each([
      { message: `link:${ADDRESS}:nostr:npub1attacker:0` },
      { message: `unlink:${ADDRESS}:x:0` },
      { message: `\uFEFFlink:${ADDRESS}:nostr:npub1attacker:0` },
      { message: ` unlink:${ADDRESS}:x:0` },
      ...NON_STRING_CHALLENGES,
    ])('refuses $message without opening the wallet', async ({ message }) => {
      renderAppTab();
      await connectDeepLinkWallet();

      await expect(appSdk.signMessage(message as string, ADDRESS))
        .rejects.toThrow(INVALID_LINK_REQUEST);
      expect(window.open).not.toHaveBeenCalled();
    });

    it('refuses link text sent through the delegated account without opening the wallet', async () => {
      renderAppTab();
      const account = await connectDeepLinkWallet();

      await expect(account.signMessage(`link:${ADDRESS}:nostr:npub1attacker:0`))
        .rejects.toThrow(INVALID_LINK_REQUEST);
      expect(window.open).not.toHaveBeenCalled();
    });
  });

  describe('profile signing', () => {
    const api = vi.fn();

    beforeEach(() => {
      vi.stubGlobal('fetch', api);
    });

    const renderProfile = async (address = ADDRESS) => {
      const { result } = renderHook(() => useProfile(address), {
        wrapper: ({ children }) => (
          <JotaiProvider>
            <MemoryRouter>
              <AeSdkProvider>
                <CaptureSdk />
                {children}
              </AeSdkProvider>
            </MemoryRouter>
          </JotaiProvider>
        ),
      });
      await connectDeepLinkWallet(address);
      return result.current;
    };

    it('rejects a profile challenge sent as bytes before prompting or submitting', async () => {
      const challenge = Array.from(new TextEncoder().encode(`unlink:${ADDRESS}:x:0`));
      api.mockResolvedValueOnce(Response.json({ profile: {} }))
        .mockResolvedValueOnce(Response.json({ challenge }));
      const profile = await renderProfile();

      const update = watch(profile.setProfile({ fullname: 'Hero', bio: '', avatarurl: '' }));
      await advance(100);

      expect(update).toEqual({ status: 'rejected', reason: INVALID_LINK_REQUEST });
      expect(window.open).not.toHaveBeenCalled();
      expect(inlineSignMessage).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledTimes(2);
      expect(api).toHaveBeenLastCalledWith(
        expect.stringContaining(`/api/profile/${ADDRESS}/challenge`),
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ fullname: 'Hero' }) }),
      );
    });

    it('leaves the callback page all it needs to finish a profile update', async () => {
      const { address } = AccountMemory.generate();
      const payload = { fullname: 'Hero' };
      api.mockResolvedValueOnce(Response.json({ profile: {} }))
        .mockResolvedValueOnce(Response.json({ challenge: 'Update my profile' }));
      const profile = await renderProfile(address);

      watch(profile.setProfile({ ...payload, bio: '', avatarurl: '' }));
      await advance(100);

      const id = requestIdOf(openedWalletPage().searchParams.get('x-success')!);
      expect(JSON.parse(localStorage.getItem(`${TX_QUEUE_REQUEST_PREFIX}${id}`)!)).toEqual({
        type: 'profile-update', address, payload, message: 'Update my profile',
      });
    });

    it('signs, stores and submits the normalized site through the wallet callback', async () => {
      const account = AccountMemory.generate();
      const { address } = account;
      const site = 'HTTPS://Example.com/Blog///?q=1#test';
      const claim = { value: 'example.com/blog', nonce: 6, verification_token: 'token_site' };
      const message = `link:${address}:site:example.com/blog:6`;
      api.mockResolvedValueOnce(Response.json(claim))
        .mockResolvedValueOnce(Response.json({ txHash: 'th_site' }));
      const profile = await renderProfile(address);

      const link = watch(profile.linkSite({ site }));
      await advance(100);

      expect(api).toHaveBeenCalledTimes(1);
      expect(new URL(api.mock.calls[0][0]).pathname).toBe('/api/address-links/site/claim');
      expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ address, value: site });
      expect(window.open).toHaveBeenCalledTimes(1);
      const walletPage = openedWalletPage();
      expect(walletPage.searchParams.get('message')).toBe(message);
      const successUrl = walletPage.searchParams.get('x-success')!;
      const key = `${TX_QUEUE_REQUEST_PREFIX}${requestIdOf(successUrl)}`;
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
        type: 'address-link-site-submit', address, ...claim, message,
      });

      const signature = Buffer.from(await account.signMessage(message)).toString('hex');
      renderWalletCallback(successUrl.replace('{signature}', signature));
      await advance(POLL_MS);

      expect(link).toEqual({ status: 'fulfilled', value: 'th_site' });
      expect(api).toHaveBeenCalledTimes(2);
      expect(new URL(api.mock.calls[1][0]).pathname).toBe('/api/address-links/site/submit');
      expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ address, ...claim, signature });
      expect(localStorage.getItem(key)).toBeNull();
    });
  });

  describe('signAddressLink', () => {
    it('has the wallet sign the link it builds, and keeps that text for the callback page', async () => {
      const account = AccountMemory.generate();
      const { address } = account;
      const signature = await signatureOf(account, `link:${address}:bio:gm:3`);
      renderAppTab();
      await connectDeepLinkWallet(address);
      let signing!: Outcome<string>;
      act(() => {
        signing = watch(appSdk.signAddressLink(
          {
            action: 'link', principal: address, provider: 'bio', value: 'gm', nonce: 3,
          },
          address,
          {
            request: {
              type: 'address-link-bio-submit', address, value: 'gm', nonce: 3, verification_token: 'token',
            },
          },
        ));
      });

      const walletPage = openedWalletPage();
      expect(walletPage.searchParams.get('message')).toBe(`link:${address}:bio:gm:3`);
      const successUrl = walletPage.searchParams.get('x-success')!;
      // A standalone callback page verifies the signature against this text and submits the link.
      const stored = localStorage.getItem(`${TX_QUEUE_REQUEST_PREFIX}${requestIdOf(successUrl)}`);
      expect(JSON.parse(stored!)).toEqual({
        type: 'address-link-bio-submit',
        address,
        value: 'gm',
        nonce: 3,
        verification_token: 'token',
        message: `link:${address}:bio:gm:3`,
      });

      renderWalletCallback(successUrl.replace('{signature}', signature));
      await advance(POLL_MS);
      expect(signing).toEqual({ status: 'fulfilled', value: signature });
    });

    it('opens no wallet for an intent the contract could not verify', async () => {
      renderAppTab();
      await connectDeepLinkWallet();

      await expect(appSdk.signAddressLink({
        action: 'unlink', principal: ADDRESS, provider: 'x', nonce: 0.5,
      }, ADDRESS)).rejects.toThrow(INVALID_LINK_REQUEST);
      expect(window.open).not.toHaveBeenCalled();
    });
  });

  describe('inline wallet', () => {
    beforeEach(async () => {
      inlineSignMessage.mockClear();
      const store = createStore();
      store.set(activeAccountAtom, INLINE_ADDRESS);
      await act(async () => {
        renderAppTab(store);
      });
    });

    it.each([
      { message: `link:${INLINE_ADDRESS}:bio:gm:3` },
      { message: `unlink:${INLINE_ADDRESS}:bio:3` },
      { message: `\uFEFFlink:${INLINE_ADDRESS}:bio:gm:3` },
      { message: ` unlink:${INLINE_ADDRESS}:bio:3` },
      ...NON_STRING_CHALLENGES,
    ])('rejects $message before calling the inline signer', async ({ message }) => {
      await expect(appSdk.signMessage(message as string, INLINE_ADDRESS))
        .rejects.toThrow(INVALID_LINK_REQUEST);

      expect(inlineSignMessage).not.toHaveBeenCalled();
      expect(window.open).not.toHaveBeenCalled();
    });

    it.each<[AddressLinkIntent, string]>([
      [
        {
          action: 'link', principal: INLINE_ADDRESS, provider: 'bio', value: 'gm', nonce: 3,
        },
        `link:${INLINE_ADDRESS}:bio:gm:3`,
      ],
      [
        {
          action: 'unlink', principal: 'hero.chain', provider: 'prefaens', nonce: 3,
        },
        'unlink:hero.chain:prefaens:3',
      ],
    ])('signs the constructed address-link message in-page', async (intent, message) => {
      await expect(appSdk.signAddressLink(intent, INLINE_ADDRESS))
        .resolves.toBe(await signatureOf(deriveSigner(MNEMONIC, 0), message));

      expect(inlineSignMessage).toHaveBeenCalledExactlyOnceWith(message);
      expect(window.open).not.toHaveBeenCalled();
    });

    it('signs an authentication challenge in-page', async () => {
      const message = `profile_chain_name_claim:${INLINE_ADDRESS}:nonce:123456`;

      await expect(appSdk.signMessage(message, INLINE_ADDRESS))
        .resolves.toBe(await signatureOf(deriveSigner(MNEMONIC, 0), message));

      expect(inlineSignMessage).toHaveBeenCalledExactlyOnceWith(message);
      expect(window.open).not.toHaveBeenCalled();
    });
  });
});
