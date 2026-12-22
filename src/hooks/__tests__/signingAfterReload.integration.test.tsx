/**
 * Signing after a page reload, while the extension has yet to take the saved session back. Runs
 * the real AeSdkProvider, useWalletConnect and aepp-sdk RPC against a fake wallet.
 */
import { Buffer } from 'node:buffer';
import { useEffect, useRef } from 'react';
import { AccountMemory, Node } from '@aeternity/aepp-sdk';
import { act, render, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { activeAccountAtom } from '@/atoms/accountAtoms';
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
});
