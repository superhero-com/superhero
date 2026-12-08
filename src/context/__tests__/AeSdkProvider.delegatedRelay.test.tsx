import { Buffer } from 'node:buffer';
import signingFixture from '@/__tests__/helpers/delegated-signing.json';
import type { Encoded } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { useContext } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { FakeBroadcastChannel, listenOn } from '@/__tests__/helpers/fakeBroadcastChannel';
import {
  TX_QUEUE_ACK_CHANNEL, TX_QUEUE_RESULT_PREFIX, transactionsQueueAtom,
} from '@/atoms/txQueueAtoms';
import { openedModalsAtom } from '@/atoms/modalAtoms';
import { TX_QUEUE_RESULT_MESSAGE } from '@/utils/txQueueRelay';
import ModalProvider from '@/components/ModalProvider';
import TransactionConfirmModal from '@/components/modals/TransactionConfirmModal';
import { AeSdkContext, AeSdkProvider } from '@/context/AeSdkProvider';
import { CURRENT_NETWORK } from '@/utils/constants';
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

vi.mock('@aeternity/aepp-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aeternity/aepp-sdk')>();
  class OfflineSdk {
    accounts: Record<string, unknown> = {};

    // eslint-disable-next-line class-methods-use-this
    getCurrentGeneration = () => new Promise(() => {});

    addAccount(account: { address: string }) {
      this.accounts[account.address] = account;
    }
  }
  return { ...actual, AeSdk: OfflineSdk, AeSdkAepp: OfflineSdk };
});

const ADDRESS = signingFixture.address;
const UNSIGNED_TX = signingFixture.unsigned as Encoded.Transaction;
const SIGNED_TX = signingFixture.signed[CURRENT_NETWORK.networkId as keyof typeof signingFixture.signed];
const SIGNATURE = 'ab'.repeat(64);
const POLL_MS = 500;
const SIGNING_TIMEOUT_MS = 5 * 60 * 1000;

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

const renderAppTab = () => {
  const store = createStore();
  const rendered = render(
    <JotaiProvider store={store}>
      <AeSdkProvider>
        <CaptureSdk />
        <ModalProvider registry={{ 'transaction-confirm': TransactionConfirmModal }} />
      </AeSdkProvider>
    </JotaiProvider>,
  );
  return Object.assign(store, { unmount: rendered.unmount });
};

type DelegatedAccount = { signTransaction: (tx: Encoded.Transaction, options?: { innerTx?: boolean }) => Promise<string> };

/** Installs ADDRESS as a deep-link wallet connect does; returns the account it signs with. */
const connectDeepLinkWallet = async (): Promise<DelegatedAccount> => {
  await act(async () => {
    await appSdk.initSdk();
  });
  await act(async () => {
    const added = appSdk.addStaticAccount(ADDRESS);
    await vi.advanceTimersByTimeAsync(100);
    await added;
  });
  return (appSdk.staticAeSdk as unknown as { accounts: Record<string, DelegatedAccount> })
    .accounts[ADDRESS];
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

describe('AeSdkProvider delegated signing relay', () => {
  let popup: { close: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.useFakeTimers();
    // SDK crypto runs in Node; use its typed-array realm for signed fixtures.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
    FakeBroadcastChannel.reset();
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    popup = { close: vi.fn(), postMessage: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    // jsdom tears the whole window down on close(); a real tab the script did not open stays.
    vi.spyOn(window, 'close').mockImplementation(() => {});
  });

  describe('signTransaction', () => {
    const startSigning = async (innerTx = false) => {
      const store = renderAppTab();
      const account = await connectDeepLinkWallet();
      let signing!: Outcome<string>;
      act(() => {
        signing = watch(account.signTransaction(UNSIGNED_TX, { innerTx }));
      });
      return { store, signing, account };
    };

    it('hands the transaction to the wallet and resolves with the one it signed', async () => {
      const { store, signing } = await startSigning();
      const acks = listenOn(TX_QUEUE_ACK_CHANNEL);

      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const walletPage = openedWalletPage();
      expect(walletPage.pathname).toBe('/sign-transaction');
      expect(walletPage.searchParams.get('transaction')).toBe(UNSIGNED_TX);
      expect(walletPage.searchParams.get('networkId')).toBe(CURRENT_NETWORK.networkId);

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

    const responseFor = (id: string, transaction = SIGNED_TX) => ({
      type: TX_QUEUE_RESULT_MESSAGE,
      id,
      transaction,
      status: 'completed',
      networkId: CURRENT_NETWORK.networkId,
    });
    const pasteResponse = (response: unknown) => {
      const input = screen.getByLabelText('Paste the wallet response from the callback tab.');
      fireEvent.change(input, { target: { value: JSON.stringify(response) } });
      fireEvent.submit(input.closest('form')!);
    };

    it('keeps polling pending requests and accepts a delayed result without nonce inference', async () => {
      const { store, signing } = await startSigning();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const id = requestIdOf(openedWalletPage().searchParams.get('x-success')!)!;
      await advance(60_000);
      expect(signing.status).toBe('pending');
      expect(store.get(transactionsQueueAtom)[id].status).toBe('pending');
      localStorage.setItem(`${TX_QUEUE_RESULT_PREFIX}${id}`, JSON.stringify({
        status: 'completed', transaction: SIGNED_TX,
      }));
      await advance(POLL_MS);
      expect(signing).toEqual({ status: 'fulfilled', value: SIGNED_TX });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('recovers in the original tab with blocked storage and BroadcastChannel', async () => {
      const { store, signing } = await startSigning();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const id = requestIdOf(openedWalletPage().searchParams.get('x-success')!)!;
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
      vi.spyOn(FakeBroadcastChannel.prototype, 'postMessage').mockImplementation(() => { throw new Error('blocked'); });
      await advance(10_000);
      expect(signing.status).toBe('pending');
      pasteResponse(responseFor(id));
      await advance(0);
      expect(signing).toEqual({ status: 'fulfilled', value: SIGNED_TX });
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });

    it('rejects wrong-request and altered responses while allowing a valid recovery', async () => {
      const { signing } = await startSigning();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const id = requestIdOf(openedWalletPage().searchParams.get('x-success')!)!;
      pasteResponse(responseFor('another-request'));
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(signing.status).toBe('pending');
      pasteResponse(responseFor(id, 'tx_bad'));
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(signing.status).toBe('pending');
      pasteResponse(responseFor(id));
      await advance(0);
      expect(signing.status).toBe('fulfilled');
    });

    it('accepts postMessage only from the opened window and exact origin after confirmation', async () => {
      const { store, signing } = await startSigning();
      const id = Object.keys(store.get(transactionsQueueAtom))[0];
      const send = (origin: string, source: Window | null) => window.dispatchEvent(new MessageEvent('message', {
        origin, source, data: responseFor(id),
      }));
      act(() => { send(window.location.origin, popup as unknown as Window); });
      expect(signing.status).toBe('pending');
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      act(() => { send('https://other.example', popup as unknown as Window); });
      act(() => { send(window.location.origin, null); });
      expect(signing.status).toBe('pending');
      act(() => { send(window.location.origin, popup as unknown as Window); });
      await advance(0);
      expect(signing).toEqual({ status: 'fulfilled', value: SIGNED_TX });
    });

    it('returns sponsored signatures to the caller without enabling callback submission', async () => {
      const { signing } = await startSigning(true);
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const walletUrl = openedWalletPage();
      const success = new URL(walletUrl.searchParams.get('x-success')!);
      expect(walletUrl.searchParams.get('innerTx')).toBe('true');
      expect(success.searchParams.has('broadcast')).toBe(false);
      const signed = signingFixture.inner[CURRENT_NETWORK.networkId as keyof typeof signingFixture.inner];
      pasteResponse(responseFor(requestIdOf(success.href)!, signed));
      await advance(0);
      expect(signing).toEqual({ status: 'fulfilled', value: signed });
    });

    it.each(['cancel', 'timeout', 'account', 'network'])('ignores late and replayed recovery after %s', async (cause) => {
      const { store, signing } = await startSigning();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const id = requestIdOf(openedWalletPage().searchParams.get('x-success')!)!;
      const recover = store.get(openedModalsAtom)[0].props!.onRecover;
      if (cause === 'cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      if (cause === 'timeout') await advance(SIGNING_TIMEOUT_MS);
      if (cause === 'account') act(() => appSdk.setActiveAccount('ak_another'));
      if (cause === 'network') act(() => appSdk.setActiveNetwork({ ...CURRENT_NETWORK, networkId: CURRENT_NETWORK.networkId === 'ae_mainnet' ? 'ae_uat' : 'ae_mainnet' }));
      await advance(POLL_MS);
      expect(signing.status).toBe('rejected');
      expect(store.get(transactionsQueueAtom)).toEqual({});
      expect(() => recover(JSON.stringify(responseFor(id)))).toThrow(/no longer waiting/);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('keeps recovery open when an unrelated tab replaces the broadcast queue', async () => {
      const { store, signing } = await startSigning();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const id = requestIdOf(openedWalletPage().searchParams.get('x-success')!)!;
      act(() => store.set(transactionsQueueAtom, {}));
      await advance(POLL_MS);
      expect(screen.getByText('Waiting for your wallet')).toBeInTheDocument();
      pasteResponse(responseFor(id));
      await advance(0);
      expect(signing.status).toBe('fulfilled');
    });

    it('starts a chained signature with a fresh confirmation screen', async () => {
      const { store, signing, account } = await startSigning();
      let second: Outcome<string> | undefined;
      const firstRecover = store.get(openedModalsAtom)[0].props!.onRecover;
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const firstId = requestIdOf(openedWalletPage().searchParams.get('x-success')!)!;
      act(() => {
        firstRecover(JSON.stringify(responseFor(firstId)));
        second = watch(account.signTransaction(UNSIGNED_TX));
      });
      await advance(0);
      expect(signing.status).toBe('fulfilled');
      expect(screen.getByRole('button', { name: 'Confirm in Wallet' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const secondId = Object.keys(store.get(transactionsQueueAtom))[0];
      expect(secondId).not.toBe(firstId);
      pasteResponse(responseFor(secondId));
      await advance(0);
      expect(second?.status).toBe('fulfilled');
    });

    it('cancels an unmounted requester and rejects its late response', async () => {
      const { store, signing } = await startSigning();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm in Wallet' }));
      const id = requestIdOf(openedWalletPage().searchParams.get('x-success')!)!;
      const recover = store.get(openedModalsAtom)[0].props!.onRecover;
      store.unmount();
      await advance(0);
      expect(signing).toEqual({ status: 'rejected', reason: 'Wallet request ended. Nothing was sent.' });
      expect(() => recover(JSON.stringify(responseFor(id)))).toThrow(/no longer waiting/);
      expect(popup.close).toHaveBeenCalled();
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
  });

  describe('signMessage', () => {
    it('falls back to the wallet and resolves with the signature it returns', async () => {
      const store = renderAppTab();
      await connectDeepLinkWallet();
      const acks = listenOn(TX_QUEUE_ACK_CHANNEL);
      let signing!: Outcome<string>;
      act(() => {
        signing = watch(appSdk.signMessage('Link my X account'));
      });

      const walletPage = openedWalletPage();
      expect(walletPage.pathname).toBe('/sign-message');
      expect(walletPage.searchParams.get('message')).toBe('Link my X account');

      const successUrl = walletPage.searchParams.get('x-success')!;
      renderWalletCallback(successUrl.replace('{signature}', SIGNATURE));
      await advance(POLL_MS);

      expect(signing).toEqual({ status: 'fulfilled', value: SIGNATURE });
      expect(acks).toEqual([{ id: requestIdOf(successUrl), status: 'completed' }]);
      expect(popup.close).toHaveBeenCalled();
      expect(store.get(transactionsQueueAtom)).toEqual({});
    });
  });
});
