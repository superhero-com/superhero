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
import { leftExternalAccountAtom } from '@/atoms/walletAtoms';
import { AeSdkProvider } from '@/context/AeSdkProvider';
import { saveManifest } from '@/features/wallet/manifest-store';
import { FAKE_WALLET_INFO, FakeWallet } from '@/hooks/__tests__/helpers/fakeWallet';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useWalletConnect } from '@/hooks/useWalletConnect';
import AccountSwitcher from '../AccountSwitcher';
import { accountSwitcherOpenAtom } from '../state';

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

const show = () => {
  const store = createStore();
  store.set(accountSwitcherOpenAtom, true);
  render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AeSdkProvider>
            <Shell />
            <AccountSwitcher />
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
    const store = show();
    await active(EXTENSION, 'yes');
    expect(row(EXTENSION)).toHaveAttribute('aria-current', 'true');
    expect(row(EXTENSION)).toHaveTextContent('Browser extension');

    fireEvent.click(row(DEVICE));
    await active(DEVICE, 'no');
    expect(store.get(accountSwitcherOpenAtom)).toBe(false);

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
    expect(store.get(leftExternalAccountAtom)).toMatchObject({ address: EXTENSION });
    fireEvent.click(screen.getByRole('button', { name: 'log out', hidden: true }));
    await active('none', 'no');
    expect(store.get(leftExternalAccountAtom)).toBeNull();
  });
});
