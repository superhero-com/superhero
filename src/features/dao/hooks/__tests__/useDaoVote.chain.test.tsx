import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { useDaoVote } from '../useDaoVote';

const AK = 'ak_46WPtSJH9Mc1rNbRaWo6k2v6Bm8dc1FuCFxS2n6gFo7M27Ucu';
const SDK = {
  address: AK,
  _resolveAccount: () => ({ address: AK }),
  getContext: () => ({}),
};

// A fake chain: who owns the sale, and the vote the first DAO held.
let owner: string;
let voteClose: bigint;
let withdrawn: boolean;

vi.mock('@/hooks', () => ({
  useAeSdk: () => ({ sdk: SDK, currentBlockHeight: 1000 }),
  useAccount: () => ({ activeAccount: AK }),
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ sdk: SDK, staticAeSdk: SDK, currentBlockHeight: 1000 }),
}));
vi.mock('bctsl-sdk', async (importOriginal) => {
  const token = {
    $options: { address: 'ct_token' },
    total_supply: async () => ({ decodedResult: 100n }),
    meta_info: async () => ({ decodedResult: { symbol: 'WC', decimals: 18n } }),
    balance: async () => ({ decodedResult: 0n }),
  };
  const daoAt = (address: string) => ({
    address,
    // Only the first DAO is the standard contract.
    state: async () => {
      if (address !== 'ct_first') throw new Error('Trying to call undefined function');
      return { vote_timeout: 960n, votes: new Map([[0n, [true, 'ct_vote']]]) };
    },
    balanceAettos: async () => '0',
    tokenContractInstance: async () => token,
  });
  return {
    ...(await importOriginal<object>()),
    initFallBack: async () => ({
      tokenContractInstance: async () => token,
      checkAndGetDAO: async () => daoAt(owner),
    }),
    initDAO: async (_sdk: unknown, address: string) => daoAt(address),
    initDAOVote: async () => ({
      state: async () => ({
        close_height: voteClose,
        vote_state: new Map([[true, 60n], [false, 0n]]),
        vote_accounts: new Map([[AK, [60n, true, withdrawn]]]),
      }),
      withdraw: async () => { withdrawn = true; },
    }),
  };
});

const renderVote = () => renderHook(() => useDaoVote({
  tokenSaleAddress: 'ct_sale', voteAddress: 'ct_vote', voteId: 0n, originalDao: 'ct_first',
}), {
  wrapper: ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })}>
      {children}
    </QueryClientProvider>
  ),
});

beforeEach(() => {
  owner = 'ct_first';
  voteClose = 900n;
  withdrawn = false;
});

describe('useDaoVote after the sale moved to a DAO without get_state', () => {
  it('still withdraws the stake', async () => {
    owner = 'ct_custom';
    const { result } = renderVote();
    await waitFor(() => expect(result.current.actions?.canWithdraw).toBe(true));

    await act(() => result.current.withdraw());

    expect(withdrawn).toBe(true);
    expect(result.current.position?.withdrawn).toBe(true);
    expect(result.current.actions?.canWithdraw).toBe(false);
  });

  it('shows the result the first DAO recorded, with nothing left to apply', async () => {
    owner = 'ct_custom';
    const { result } = renderVote();

    await waitFor(() => expect(result.current.status).toBe('applied'));
    expect(result.current.fromEarlierDao).toBe(true);
  });

  it('offers neither voting nor applying, but taking the vote back while it is open', async () => {
    owner = 'ct_custom';
    voteClose = 1100n;
    const { result } = renderVote();

    await waitFor(() => expect(result.current.fromEarlierDao).toBe(true));
    expect(result.current.actions).toEqual({
      canVote: false, canRevoke: true, canWithdraw: false, canApply: false,
    });
  });

  it('does not treat a vote of the current DAO as an earlier one', async () => {
    const { result } = renderVote();

    await waitFor(() => expect(result.current.status).toBe('applied'));
    expect(result.current.fromEarlierDao).toBe(false);
  });
});
