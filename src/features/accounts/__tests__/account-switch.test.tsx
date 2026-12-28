/** Runs the real provider, SDK connection and stores against an extension on the page. */
import { useEffect, useRef } from 'react';
import { Node } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { installIndexedDb } from '@/__tests__/helpers/browserStorage';
import { externalAccountsAtom, reconnectWalletAtom } from '@/atoms/walletAtoms';
import { AeSdkProvider } from '@/context/AeSdkProvider';
import { saveManifest } from '@/features/wallet/manifest-store';
import { FAKE_WALLET_INFO, FakeWallet } from '@/hooks/__tests__/helpers/fakeWallet';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useWalletConnect } from '@/hooks/useWalletConnect';
import AccountList from '../AccountList';

vi.mock('@/libs/WebSocketClient', () => ({ default: { connect: vi.fn(), disconnect: vi.fn() } }));
vi.mock('@/features/wallet/components/WalletSignPrompt', () => ({ default: () => null }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({}) }));
vi.mock('@/features/nostr-link/link-flow', () => ({ fetchNostrLink: async () => null }));

const EXTENSION = 'ak_46WPtSJH9Mc1rNbRaWo6k2v6Bm8dc1FuCFxS2n6gFo7M27Ucu';
const DEVICE = 'ak_4yo5ZzPDUKCsoucyTX2GfktgoyjxM9cjFUWqkiQsUJrWLdLS7';

/** What the app shell does at start. */
const Shell = () => {
  const { initSdk, activeAccount, sdkInitialized } = useAeSdk();
  const { attemptReconnection, walletConnected, disconnectWallet } = useWalletConnect();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    initSdk();
  }, [initSdk]);
  useEffect(() => {
    if (sdkInitialized) attemptReconnection();
  }, [sdkInitialized, activeAccount, walletConnected, attemptReconnection]);
  return (
    <>
      <output data-testid="account">{activeAccount ?? 'none'}</output>
      <output data-testid="connected">{walletConnected ? 'yes' : 'no'}</output>
      <button type="button" onClick={disconnectWallet}>log out</button>
    </>
  );
};

const onDone = vi.fn();
const show = () => {
  const store = createStore();
  render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AeSdkProvider>
            <Shell />
            <AccountList onDone={onDone} />
          </AeSdkProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </Provider>,
  );
  return store;
};
const row = (address: string) => screen.getByRole('button', { name: new RegExp(address.slice(0, 6)) });
const active = (address: string, connected: 'yes' | 'no') => waitFor(() => {
  expect(screen.getByTestId('account')).toHaveTextContent(address);
  expect(screen.getByTestId('connected')).toHaveTextContent(connected);
}, { timeout: 5000 });

describe('switching between a wallet on this device and an extension', () => {
  let wallet: FakeWallet;
  beforeEach(() => {
    installIndexedDb();
    onDone.mockClear();
    vi.spyOn(Node.prototype, 'getCurrentGeneration').mockResolvedValue({ keyBlock: { height: 1 } } as any);
    saveManifest({
      accounts: [{ index: 0, address: DEVICE, label: 'Account 1' }], activeAddress: DEVICE,
    });
    localStorage.setItem('account:activeAccount', JSON.stringify(EXTENSION));
    localStorage.setItem('wallet:walletInfo', JSON.stringify(FAKE_WALLET_INFO));
    wallet = new FakeWallet(EXTENSION);
    wallet.install();
    wallet.startAnnouncing();
  });
  afterEach(async () => {
    // Closes the connection: the SDK would go on listening on the window all tests share.
    fireEvent.click(screen.getByRole('button', { name: 'log out', hidden: true }));
    await active('none', 'no');
    wallet.uninstall();
  });

  it('goes to the device wallet and back, on one extension connection', async () => {
    show();
    await active(EXTENSION, 'yes');
    expect(screen.getByText('Browser extension')).toBeVisible();

    fireEvent.click(row(DEVICE));
    await active(DEVICE, 'no');
    expect(onDone).toHaveBeenCalledOnce();
    expect(row(EXTENSION)).toHaveTextContent('Browser extension');

    // The extension is still there, and must not pull the app away.
    act(() => wallet.switchAccount(EXTENSION));
    await active(DEVICE, 'no');

    fireEvent.click(row(EXTENSION));
    await active(EXTENSION, 'yes');
    expect(wallet.connectionOpens).toBe(1);

    // Back on the extension, its own account changes count again.
    act(() => wallet.switchAccount('ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ'));
    await active('ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ', 'yes');
  });

  it.each([
    ['another account is selected in it', () => {
      wallet.currentAddress = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';
    }, /Select ak_46W…Ucu in your wallet/],
    ['the user declines', () => { wallet.rejectsSubscription = true; }, /didn’t confirm/],
  ])('stays on the device wallet when %s', async (_, arrange, message) => {
    show();
    await active(EXTENSION, 'yes');
    fireEvent.click(row(DEVICE));
    await active(DEVICE, 'no');
    arrange();
    fireEvent.click(row(EXTENSION));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    await active(DEVICE, 'no');
  });

  it('forgets the extension account on log out', async () => {
    const store = show();
    await active(EXTENSION, 'yes');
    fireEvent.click(row(DEVICE));
    await active(DEVICE, 'no');
    expect(store.get(externalAccountsAtom)).toMatchObject([{ address: EXTENSION }]);
    fireEvent.click(screen.getByRole('button', { name: 'log out', hidden: true }));
    await active('none', 'no');
    expect(store.get(externalAccountsAtom)).toEqual([]);
  });

  it('adds a second extension account and keeps the first', async () => {
    const store = show();
    await active(EXTENSION, 'yes');
    fireEvent.click(row(DEVICE));
    await active(DEVICE, 'no');
    const other = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';
    wallet.currentAddress = other;
    const add = () => act(async () => store.get(reconnectWalletAtom).switchTo());
    expect(await add()).toBe('switched');
    await active(other, 'yes');
    expect(row(EXTENSION)).toHaveTextContent('Browser extension');
    expect(row(DEVICE)).toBeVisible();
    // The wallet still has the active account selected, so there is nothing to add.
    expect(await add()).toBe('other-account');
    await active(other, 'yes');
  });
});
