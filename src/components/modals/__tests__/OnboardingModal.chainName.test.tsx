import React from 'react';
import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createStore, Provider } from 'jotai';
import { AccountsService } from '@/api/generated/services/AccountsService';
import { chainNamesAtom, nameSetupAtom } from '@/atoms/walletAtoms';
import { SuperheroApi } from '@/api/backend';
import OnboardingModal from '../OnboardingModal';

const ADDRESS = 'ak_gAWT7XdGs2wtyCMPJe1K1SneofRFeDGf6Sp5ueftdev36XwHH';

const OLD_SKIP = `sh:chain-name-step-dismissed:${ADDRESS}`;
const disconnect = vi.hoisted(() => vi.fn());

// The passkey card stands in for every way in: it reports a connected wallet.
vi.mock('@/components/PasskeyConnectCard', () => ({
  default: ({ onConnected }: { onConnected: (address: string) => void }) => (
    <button type="button" onClick={() => onConnected(ADDRESS)}>Use test wallet</button>
  ),
}));
vi.mock('@/components/AgentOnboardCard', () => ({ default: () => null }));
vi.mock('@/components/MobileAppInstall', () => ({ MobileAppCard: () => null }));
vi.mock('@/hooks', () => ({
  useAeSdk: () => ({ activeAccount: null, addStaticAccount: vi.fn() }),
  useWalletConnect: () => ({
    connectWallet: vi.fn(), disconnectWallet: disconnect, connectingWallet: false,
  }),
}));
// The step itself is covered in ChainNameStep.test.tsx.
vi.mock('@/components/onboarding/ChainNameStep', () => ({
  default: ({ onDone }: { onDone: () => void }) => (
    <div>
      <h2>Pick your .chain name</h2>
      <button type="button" onClick={onDone}>Claimed</button>
    </div>
  ),
}));

function renderModal(store = createStore(), resumeAddress?: string) {
  const onClose = vi.fn();
  const onConnected = vi.fn();
  const view = render(
    <MemoryRouter>
      <Provider store={store}>
        <OnboardingModal
          resumeAddress={resumeAddress}
          onClose={onClose}
          onConnected={onConnected}
        />
      </Provider>
    </MemoryRouter>,
  );
  return {
    onClose, onConnected, store, ...view,
  };
}

async function connect() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Use test wallet' }));
  });
}

describe('onboarding .chain name step', () => {
  let lookup: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(SuperheroApi, 'getChainNameClaimStatus').mockResolvedValue({ status: 'not_started' });
    lookup = vi.spyOn(AccountsService, 'getChainNamesForAddresses')
      .mockResolvedValue({ [ADDRESS]: null } as any);
    vi.spyOn(SuperheroApi, 'checkChainNameSponsorship').mockResolvedValue({ sponsorable: true } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('offers the step to a new wallet with no name, before closing', async () => {
    const { onClose, onConnected } = renderModal();
    await connect();

    expect(await screen.findByRole('heading', { name: 'Pick your .chain name' })).toBeInTheDocument();
    expect(lookup).toHaveBeenCalledWith({ addresses: ADDRESS });
    expect(onClose).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('ignores old dismissals and lets a visitor disconnect without finishing sign-in', async () => {
    window.localStorage.setItem(OLD_SKIP, '1');
    const { onClose, onConnected, store } = renderModal();
    await connect();
    expect(await screen.findByText('Pick your .chain name')).toBeVisible();
    expect(store.get(nameSetupAtom)).toBe(ADDRESS);
    expect(window.localStorage.getItem(OLD_SKIP)).toBeNull();
    expect(screen.queryByRole('button', { name: /close|later|skip/i })).toBeNull();
    expect(screen.queryByText('Optional')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Disconnect' })); });
    expect(disconnect).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(store.get(nameSetupAtom)).toBeNull();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('finishes onboarding after a claim', async () => {
    const { onClose, onConnected } = renderModal();
    await connect();
    fireEvent.click(await screen.findByRole('button', { name: 'Claimed' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConnected).toHaveBeenCalledWith(ADDRESS);
    expect(window.localStorage.getItem(OLD_SKIP)).toBeNull();
  });

  it('skips the step for a wallet that already owns a name', async () => {
    lookup.mockResolvedValue({ [ADDRESS]: 'alreadyowned1234.chain' } as any);
    const { onClose, onConnected } = renderModal();
    await connect();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConnected).toHaveBeenCalledWith(ADDRESS);
    expect(screen.queryByRole('heading', { name: 'Pick your .chain name' })).not.toBeInTheDocument();
  });

  it('skips the lookup when the name is already known here', async () => {
    const store = createStore();
    store.set(chainNamesAtom, { [ADDRESS]: 'known12345678.chain' });
    const { onConnected } = renderModal(store);
    await connect();

    expect(onConnected).toHaveBeenCalledWith(ADDRESS);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('requires a successful lookup and provides a retry instead of granting access', async () => {
    lookup.mockRejectedValueOnce(new Error('offline'));
    const { onConnected } = renderModal();
    await connect();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t check/);
    expect(onConnected).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Pick your .chain name')).toBeVisible();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('times out into a retry without accepting a stale response', async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (result: unknown) => void;
      lookup.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
      const { onConnected } = renderModal();
      await connect();
      await act(async () => vi.advanceTimersByTimeAsync(8100));
      expect(screen.getByRole('alert')).toBeVisible();
      await act(async () => resolve({ [ADDRESS]: 'somebody.chain' }));
      expect(onConnected).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resumes an interrupted sign-in without turning unmount into success', async () => {
    const first = renderModal();
    await connect();
    await screen.findByText('Pick your .chain name');
    first.unmount();
    expect(first.onConnected).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('wallet:pendingNameSetup')).toBe(JSON.stringify(ADDRESS));
    const second = renderModal(createStore(), ADDRESS);
    expect(await screen.findByText('Pick your .chain name')).toBeVisible();
    expect(second.onConnected).not.toHaveBeenCalled();
  });

  it('waits for an interrupted sponsored claim and rechecks without signing twice', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(SuperheroApi.getChainNameClaimStatus)
        .mockResolvedValueOnce({ status: 'pending', name: 'registering-me.chain' })
        .mockResolvedValueOnce({ status: 'completed', name: 'registering-me.chain' });
      const { onConnected } = renderModal(createStore(), ADDRESS);
      await act(async () => vi.advanceTimersByTimeAsync(10));
      expect(screen.getByRole('status')).toHaveTextContent(/registration can take/i);
      expect(screen.queryByText('Pick your .chain name')).toBeNull();
      expect(onConnected).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTimeAsync(5100));
      expect(onConnected).toHaveBeenCalledWith(ADDRESS);
    } finally {
      vi.useRealTimers();
    }
  });
});
