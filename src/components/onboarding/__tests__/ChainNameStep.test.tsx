import React from 'react';
import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createStore, Provider } from 'jotai';
import { chainNamesAtom } from '@/atoms/walletAtoms';
import ChainNameStep from '../ChainNameStep';

const ADDRESS = 'ak_gAWT7XdGs2wtyCMPJe1K1SneofRFeDGf6Sp5ueftdev36XwHH';
const NAME = 'mynewname1234';

const mockCheckSponsorship = vi.fn();
vi.mock('@/api/backend', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    SuperheroApi: {
      ...actual.SuperheroApi,
      checkChainNameSponsorship: (...args: any[]) => mockCheckSponsorship(...args),
    },
  };
});

const mockClaim = {
  canClaim: true,
  checkNameAvailability: vi.fn(),
  claimSponsoredChainName: vi.fn(),
  claimSelfFundedChainName: vi.fn(),
};
vi.mock('@/hooks/useClaimChainName', () => ({ useClaimChainName: () => mockClaim }));

const mockNotifications = {
  notifySubmitted: vi.fn(),
  notifyPending: vi.fn(),
  notifyConfirmed: vi.fn(),
  notifyError: vi.fn(),
};
vi.mock('@/features/transaction-notification', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, useTransactionNotification: () => mockNotifications };
});

const sponsored = (sponsorable: boolean) => ({
  name: `${NAME}.chain`,
  sponsorable,
  sponsor_configured: true,
  sponsor_balance_aettos: null,
  required_balance_aettos: '0',
  reason: null,
});

function renderStep(onDone = vi.fn(), store = createStore()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onRecheck = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <Provider store={store}>
        <ChainNameStep address={ADDRESS} onDone={onDone} onRecheck={onRecheck} checkDelayMs={0} />
      </Provider>
    </QueryClientProvider>,
  );
  return { onDone, onRecheck, store };
}

async function type(value: string) {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value } });
  // Debounce (0 ms) plus the two lookups.
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
}

describe('ChainNameStep', () => {
  beforeEach(() => {
    mockClaim.canClaim = true;
    mockClaim.checkNameAvailability.mockResolvedValue(true);
    mockCheckSponsorship.mockResolvedValue(sponsored(true));
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('leads with a free name when the sponsor can pay for one', async () => {
    renderStep();
    expect(await screen.findByRole('heading', { name: 'Get your free .chain name' })).toBeInTheDocument();
    expect(screen.getByText(/Superhero pays the network fee/)).toBeInTheDocument();
    expect(mockCheckSponsorship).toHaveBeenCalledWith('a'.repeat(13));
  });

  it('makes no free promise when the sponsor cannot pay', async () => {
    mockCheckSponsorship.mockResolvedValue(sponsored(false));
    renderStep();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
    expect(screen.getByRole('heading', { name: 'Pick your .chain name' })).toBeInTheDocument();
    expect(screen.queryByText(/Superhero pays the network fee/)).not.toBeInTheDocument();
  });

  it('makes no free promise when the sponsor check fails', async () => {
    mockCheckSponsorship.mockRejectedValue(new Error('offline'));
    renderStep();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });
    expect(screen.getByRole('heading', { name: 'Pick your .chain name' })).toBeInTheDocument();
  });

  it('asks for a longer name before checking anything', async () => {
    renderStep();
    await type('short');
    expect(screen.getByText('5/13 characters before .chain')).toBeInTheDocument();
    expect(mockClaim.checkNameAvailability).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Claim' })).toBeDisabled();
  });

  it('can retry a stalled name check without accepting its late result', async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (result: boolean) => void;
      mockClaim.checkNameAvailability.mockImplementationOnce(
        () => new Promise((done) => { resolve = done; }),
      );
      renderStep();
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: NAME } });
      await act(async () => vi.advanceTimersByTimeAsync(10001));
      expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
      await act(async () => resolve(true));
      expect(screen.queryByRole('button', { name: 'Claim for free' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects characters a name cannot have', async () => {
    renderStep();
    await type('bad_name_with_underscore');
    expect(screen.getByText(/can use letters, numbers, and hyphens/)).toBeInTheDocument();
    expect(mockClaim.checkNameAvailability).not.toHaveBeenCalled();
  });

  it('says when the name is taken and blocks the claim', async () => {
    mockClaim.checkNameAvailability.mockResolvedValue(false);
    renderStep();
    await type(NAME);
    expect(screen.getByText('That .chain name is already taken. Try another one.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Claim' })).toBeDisabled();
  });

  it('shows Free for a sponsored name and claims it through the sponsored hook', async () => {
    mockClaim.claimSponsoredChainName.mockImplementation(async ({ onSubmitted }) => {
      onSubmitted?.({ status: 'pending', name: `${NAME}.chain` });
      return { status: 'completed', name: `${NAME}.chain` };
    });
    const { onDone, store } = renderStep();
    await type(NAME);

    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(screen.getByText('Free')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Claim for free' }));
    });

    expect(mockClaim.claimSponsoredChainName).toHaveBeenCalledWith(
      expect.objectContaining({ name: NAME }),
    );
    expect(mockClaim.claimSelfFundedChainName).not.toHaveBeenCalled();
    expect(await screen.findByText(`${NAME}.chain is yours`)).toBeInTheDocument();
    expect(store.get(chainNamesAtom)[ADDRESS]).toBe(`${NAME}.chain`);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('never asks a newcomer to pay, even if sponsorship changes while typing', async () => {
    const { onDone } = renderStep();
    await screen.findByText(/Superhero pays the network fee/);
    mockCheckSponsorship.mockResolvedValue(sponsored(false));
    await type(NAME);
    expect(screen.getByText(/temporarily unavailable/i)).toBeVisible();
    expect(screen.queryByText(/Superhero pays the network fee/)).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter' });
    expect(mockClaim.claimSelfFundedChainName).not.toHaveBeenCalled();
    expect(mockClaim.claimSponsoredChainName).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    mockCheckSponsorship.mockResolvedValue(sponsored(true));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Claim for free' })).toBeEnabled();
  });

  it('waits for confirmation and checks the original claim if polling fails', async () => {
    let reject!: (error: Error) => void;
    mockClaim.claimSponsoredChainName.mockImplementationOnce(({ onSubmitted }) => {
      onSubmitted({ status: 'pending', name: `${NAME}.chain` });
      return new Promise((_, fail) => { reject = fail; });
    });
    const { onDone, onRecheck } = renderStep();
    await type(NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Claim for free' }));
    expect(await screen.findByText(/registration can take/i)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    await act(async () => reject(new Error('offline')));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(onRecheck).toHaveBeenCalledOnce();
    expect(mockClaim.claimSponsoredChainName).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows claim errors the way the profile editor does', async () => {
    mockClaim.claimSponsoredChainName.mockRejectedValue(new Error('User rejected the request'));
    renderStep();
    await type(NAME);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Claim for free' }));
    });

    expect(await screen.findByRole('alert'))
      .toHaveTextContent('You declined the request in your wallet. Please try again.');
    expect(mockNotifications.notifyError).toHaveBeenCalled();
    // Back on the form, so the user can retry.
    expect(screen.getByRole('button', { name: 'Claim for free' })).toBeEnabled();
  });

  it('explains the required name and future shorter names without a skip path', async () => {
    const { onDone } = renderStep();
    expect(await screen.findByText('Required to finish setup')).toBeVisible();
    expect(screen.getByLabelText('Name')).toBeRequired();
    expect(screen.getByText(/register a shorter .chain name later/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /later|skip/i })).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(mockClaim.claimSponsoredChainName).not.toHaveBeenCalled();
  });
});
