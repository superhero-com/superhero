/**
 * Signing after a page reload, while the extension has yet to take the saved session back. Runs
 * the real AeSdkProvider, useWalletConnect and aepp-sdk RPC against a fake wallet.
 */
import { Buffer } from 'node:buffer';
import { useEffect, useRef } from 'react';
import {
  AccountMemory, buildTx, Node, Tag,
} from '@aeternity/aepp-sdk';
import { act, render, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { signWith } from '@/__tests__/helpers/extensionWallet';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { transactionsQueueAtom } from '@/atoms/txQueueAtoms';
import { connectingWalletAtom, walletConnectedAtom, walletInfoAtom } from '@/atoms/walletAtoms';
import { AeSdkProvider } from '@/context/AeSdkProvider';
import { manifestForFirstAccount, saveManifest } from '@/features/wallet/manifest-store';
import { AccountChangedError } from '@/utils/pinSigner';
import { useAeSdk } from '../useAeSdk';
import { useWalletConnect } from '../useWalletConnect';
import { FAKE_WALLET_INFO, FakeWallet } from './helpers/fakeWallet';

vi.mock('@/libs/WebSocketClient', () => ({
  default: { connect: vi.fn(), disconnect: vi.fn() },
}));
const passkey = vi.hoisted(() => ({ signMessage: undefined as unknown }));
vi.mock('@/features/wallet/inline-sdk-account', () => ({
  createInlineSdkAccount: ({ address }: { address: string }) => ({ address, ...passkey }),
}));

const MESSAGE = 'Mute this room';
const NOT_CONNECTED = 'Your wallet is not connected';
let app: ReturnType<typeof useAeSdk>;
let signOut: () => Promise<void>;
let store: ReturnType<typeof createStore>;

/** Mirrors App.tsx's boot wiring, like the probe in walletReconnectFlow.integration.test.tsx. */
const AppShell = () => {
  const sdk = useAeSdk();
  const {
    attemptReconnection, walletInfo, connectingWallet, walletConnected, disconnectWallet,
  } = useWalletConnect();
  const hasInitializedRef = useRef(false);
  app = sdk;
  signOut = disconnectWallet;

  const { initSdk, sdkInitialized, activeAccount } = sdk;
  useEffect(() => {
    if (hasInitializedRef.current) return;
    hasInitializedRef.current = true;
    initSdk();
  }, [initSdk]);
  useEffect(() => {
    if (sdkInitialized) attemptReconnection();
  }, [
    sdkInitialized, activeAccount, walletInfo, connectingWallet, walletConnected,
    attemptReconnection,
  ]);
  return null;
};

/** Follows a signature while the test drives the clock: its outcome, or 'pending'. */
const watch = (signing: Promise<unknown>) => {
  const outcome = { value: 'pending' };
  signing.then(
    () => { outcome.value = 'signed'; },
    (error: Error) => { outcome.value = error.message; },
  );
  return outcome;
};
const useFakeTimeouts = () => vi.useFakeTimers({
  toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true,
});
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('signing after a page reload', () => {
  let account: AccountMemory;
  let extension: FakeWallet;

  beforeEach(() => {
    // The SDK checks Node buffers against Uint8Array, which jsdom supplies from another realm.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
    vi.spyOn(Node.prototype, 'getCurrentGeneration')
      .mockResolvedValue({ keyBlock: { height: 1 } } as never);
    vi.spyOn(window, 'open').mockReturnValue(null);
    account = AccountMemory.generate();
    extension = new FakeWallet(account.address);
    extension.signMessage = vi.fn(async (message) => Buffer
      .from(await account.signMessage(message)).toString('hex'));
    // The SDK reads the signer of a transaction from its sender, so no real signature is needed.
    extension.signTransaction = vi.fn(async ({ tx }) => tx);
    extension.install();
    localStorage.setItem('account:activeAccount', JSON.stringify(account.address));
    localStorage.setItem('wallet:walletInfo', JSON.stringify(FAKE_WALLET_INFO));
  });

  afterEach(() => {
    vi.useRealTimers();
    extension.uninstall();
    // Its listener on the window would otherwise pick up the next test's messages.
    if (app.aeSdk.rpcClient) act(() => app.aeSdk.disconnectWallet());
    localStorage.clear();
  });

  const reload = async () => {
    store = createStore();
    render(
      <Provider store={store}>
        <MemoryRouter>
          <AeSdkProvider><AppShell /></AeSdkProvider>
        </MemoryRouter>
      </Provider>,
    );
    await waitFor(() => expect(store.get(connectingWalletAtom)).toBe(true));
  };

  /** Lets the app's own attempt fail, as after a declined prompt. */
  const reloadAndDecline = async () => {
    extension.rejectsSubscription = true;
    extension.startAnnouncing();
    await reload();
    await waitFor(() => expect(store.get(connectingWalletAtom)).toBe(false));
    expect(extension.subscriptions).toBe(1);
  };

  const reloadToPrompt = async () => {
    extension.keepsPromptOpen = true;
    extension.startAnnouncing();
    await reload();
    await waitFor(() => expect(extension.subscriptions).toBe(1));
  };

  const signMessage = () => app.signMessage(MESSAGE, account.address);
  const savedAccount = () => JSON.parse(localStorage.getItem('account:activeAccount') ?? 'null');

  it('waits for the extension, then has it sign', async () => {
    await reload();
    const signing = signMessage();
    extension.startAnnouncing();

    const signature = await extension.signMessage(MESSAGE);
    await act(() => expect(signing).resolves.toBe(signature));
    await expect(signMessage()).resolves.toBe(signature);
    expect(extension.connectionOpens).toBe(1);
    expect(window.open).not.toHaveBeenCalled();
  });

  it.each([
    ['comes back on another account', () => {
      extension.currentAddress = AccountMemory.generate().address;
    }],
    ['has no account selected', () => { extension.selectsNoAccount = true; }],
  ])('asks for no signature once the extension %s', async (_name, change) => {
    change();
    await reload();
    const signing = signMessage();
    extension.startAnnouncing();

    await act(() => expect(signing).rejects.toThrow(AccountChangedError));
    expect(extension.signMessage).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('asks again on the open connection after a declined prompt', async () => {
    await reloadAndDecline();
    extension.rejectsSubscription = false;
    const accounts: unknown[] = [];
    store.sub(activeAccountAtom, () => accounts.push(store.get(activeAccountAtom)));

    await act(signMessage);

    expect(extension.connectionOpens).toBe(1);
    expect(extension.subscriptions).toBe(2);
    expect(accounts).not.toContain(undefined);
    expect(app.sdk).toBe(app.aeSdk);
  });

  it('keeps the user signed in when the prompt is declined again', async () => {
    await reloadAndDecline();

    await act(() => expect(signMessage()).rejects.toThrow(NOT_CONNECTED));

    expect(app.activeAccount).toBe(account.address);
    expect(savedAccount()).toBe(account.address);
    expect(window.open).not.toHaveBeenCalled();
  });

  it('signs for everyone waiting once a slow prompt is approved', async () => {
    useFakeTimeouts();
    await reloadToPrompt();
    const signatures = [watch(signMessage()), watch(signMessage())];

    await advance(55_000);
    expect(signatures).toEqual([{ value: 'pending' }, { value: 'pending' }]);
    extension.approvePrompt();
    await advance(100);

    expect(signatures).toEqual([{ value: 'signed' }, { value: 'signed' }]);
    expect(extension.connectionOpens).toBe(1);
    expect(extension.subscriptions).toBe(1);
  });

  it('gives up on an ignored prompt after a minute, and connects if it is approved later', async () => {
    useFakeTimeouts();
    await reloadToPrompt();
    const signing = watch(signMessage());

    await advance(60_000);
    expect(signing.value).toBe(NOT_CONNECTED);
    expect(store.get(connectingWalletAtom)).toBe(false);
    extension.approvePrompt();
    await advance(100);

    expect(store.get(walletConnectedAtom)).toBe(true);
    expect(app.sdk).toBe(app.aeSdk);
  });

  it('gives up on an unanswered connection after 10 seconds, and can connect again', async () => {
    useFakeTimeouts();
    extension.ignoredMethod = 'connection.open';
    extension.startAnnouncing();
    await reload();
    await waitFor(() => expect(extension.ignored).toBe(1));
    const signing = watch(signMessage());

    await advance(10_000);
    expect(signing.value).toBe(NOT_CONNECTED);
    expect(store.get(connectingWalletAtom)).toBe(false);
    expect(savedAccount()).toBe(account.address);

    extension.ignoredMethod = '';
    await act(signMessage);
    expect(store.get(walletConnectedAtom)).toBe(true);
  });

  it('opens a link only once the page has found no extension', async () => {
    useFakeTimeouts();
    await reload();
    const signing = watch(signMessage());

    await advance(15_000);
    expect(signing.value).toBe(NOT_CONNECTED);
    expect(window.open).not.toHaveBeenCalled();

    act(() => { watch(signMessage()); });
    expect(window.open).toHaveBeenCalledOnce();
  });

  it('stays signed out when the user leaves while the prompt is open', async () => {
    await reloadToPrompt();

    await act(() => signOut());
    expect(store.get(connectingWalletAtom)).toBe(false);
    await act(async () => extension.approvePrompt());

    expect(app.activeAccount).toBeUndefined();
    expect(store.get(walletConnectedAtom)).toBe(false);
  });

  it('asks for nothing when the user left before the extension was found', async () => {
    await reload();
    // Another tab, or another part of the page: this one's search goes on.
    act(() => {
      store.set(walletInfoAtom, undefined);
      store.set(activeAccountAtom, undefined);
    });
    extension.startAnnouncing();

    await waitFor(() => expect(store.get(connectingWalletAtom)).toBe(false));
    expect(extension.connectionOpens).toBe(0);
    expect(store.get(walletInfoAtom)).toBeUndefined();
  });

  it('keeps the account the user changed to while the prompt was open', async () => {
    const other = AccountMemory.generate().address;
    await reloadToPrompt();
    const signing = expect(signMessage()).rejects.toThrow(AccountChangedError);

    act(() => store.set(activeAccountAtom, other));
    await act(async () => extension.approvePrompt());

    await signing;
    expect(app.activeAccount).toBe(other);
    expect(extension.signMessage).not.toHaveBeenCalled();
  });

  it('does not make a passkey account wait for the extension', async () => {
    saveManifest(manifestForFirstAccount(account.address));
    passkey.signMessage = (message: string) => account.signMessage(message);
    await reloadToPrompt();

    await signMessage();

    expect(store.get(connectingWalletAtom)).toBe(true);
    expect(extension.signMessage).not.toHaveBeenCalled();
  });

  describe('a transaction', () => {
    const spend = () => buildTx({
      tag: Tag.SpendTx,
      senderId: account.address,
      recipientId: account.address,
      amount: 1,
      nonce: 1,
      fee: 2e13,
    });
    const requests = () => Object.values(store.get(transactionsQueueAtom));
    /** The sdk an action keeps from the render it began in, before the extension is back. */
    const restoredSdk = async () => {
      await waitFor(() => expect(app.staticAeSdk.addresses()).toEqual([account.address]));
      expect(app.sdk).toBe(app.staticAeSdk);
      return app.sdk;
    };

    it('waits for the extension, which then signs for the whole action', async () => {
      await reload();
      const sdk = await restoredSdk();
      const signing = signWith(sdk, spend());
      extension.startAnnouncing();
      await act(() => expect(signing).resolves.toBe(spend()));

      // A name claim, say, whose later steps come after the wallet moved to another account.
      act(() => extension.switchAccount(AccountMemory.generate().address));
      await expect(signWith(sdk, spend())).resolves.toBe(spend());

      expect(vi.mocked(extension.signTransaction).mock.calls.map(([{ onAccount }]) => onAccount))
        .toEqual([account.address, account.address]);
      expect(requests()).toEqual([]);
    });

    it('is refused when the extension comes back on another account', async () => {
      extension.currentAddress = AccountMemory.generate().address;
      await reload();
      const signing = signWith(await restoredSdk(), spend());
      extension.startAnnouncing();

      await act(() => expect(signing).rejects.toThrow(AccountChangedError));
      expect(extension.signTransaction).not.toHaveBeenCalled();
      expect(requests()).toEqual([]);
    });

    it('is left alone when the user signs out during the wait', async () => {
      useFakeTimeouts();
      await reloadToPrompt();
      const signing = watch(signWith(await restoredSdk(), spend()));

      await act(() => signOut());
      await advance(60_000);

      expect(signing.value).toBe(NOT_CONNECTED);
      expect(requests()).toEqual([]);
    });

    it('is refused when the user changes to an account the extension does not share', async () => {
      useFakeTimeouts();
      await reloadToPrompt();
      const signing = expect(signWith(await restoredSdk(), spend()))
        .rejects.toThrow(AccountChangedError);

      act(() => store.set(activeAccountAtom, AccountMemory.generate().address));
      await advance(60_000);

      await signing;
      expect(requests()).toEqual([]);
    });

    it('asks to confirm in the web wallet when the prompt is declined', async () => {
      await reloadAndDecline();
      const sdk = await restoredSdk();

      act(() => { watch(signWith(sdk, spend())); });

      await waitFor(() => expect(requests()).toMatchObject([{ status: 'pending', tx: spend() }]));
      expect(extension.subscriptions).toBe(2);
      expect(app.activeAccount).toBe(account.address);
    });

    it('asks to confirm in the web wallet at once when the page found no extension', async () => {
      useFakeTimeouts();
      await reload();
      const sdk = await restoredSdk();
      await advance(15_000);

      act(() => { watch(signWith(sdk, spend())); });

      expect(requests()).toMatchObject([{ status: 'pending', tx: spend() }]);
    });

    it('is not signed once its action was cancelled during the wait', async () => {
      await reloadToPrompt();
      const sdk = await restoredSdk();
      const cancellation = new AbortController();
      const options = { networkId: 'ae_uat', signal: cancellation.signal };
      const signing = expect(sdk.getContext().onAccount.signTransaction(spend(), options))
        .rejects.toThrow('Trade cancelled');

      cancellation.abort(new Error('Trade cancelled'));
      await act(async () => extension.approvePrompt());

      await signing;
      expect(extension.signTransaction).not.toHaveBeenCalled();
      expect(requests()).toEqual([]);
    });
  });
});
