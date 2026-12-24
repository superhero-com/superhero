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
let height: number;
let owner: string;
let supply: bigint;
let applied: boolean;
let yes: bigint;
let voteClose: bigint;
let withdrawn: boolean;
let voteReads: number;
let voteReadsFail: boolean;

vi.mock('@/hooks', () => ({
  useAeSdk: () => ({ sdk: SDK, currentBlockHeight: height }),
  useAccount: () => ({ activeAccount: AK }),
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ sdk: SDK, staticAeSdk: SDK, currentBlockHeight: height }),
}));
vi.mock('bctsl-sdk', async (importOriginal) => {
  const token = {
    $options: { address: 'ct_token' },
    total_supply: async () => ({ decodedResult: supply }),
    meta_info: async () => ({ decodedResult: { symbol: 'WC', decimals: 18n } }),
    balance: async () => ({ decodedResult: 0n }),
  };
  const daoAt = (address: string) => ({
    address,
    // Only the first DAO is the standard contract.
    state: async () => {
      if (address !== 'ct_first') throw new Error('Trying to call undefined function');
      return { vote_timeout: 960n, votes: new Map([[0n, [applied, 'ct_vote']]]) };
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
      state: async () => {
        voteReads += 1;
        if (voteReadsFail) throw new Error('node unreachable');
        return {
          close_height: voteClose,
          vote_state: new Map([[true, yes], [false, 0n]]),
          vote_accounts: new Map([[AK, [60n, true, withdrawn]]]),
        };
      },
      withdraw: async () => { withdrawn = true; },
    }),
  };
});

const renderVote = () => renderHook(() => useDaoVote({
  tokenSaleAddress: 'ct_sale', voteAddress: 'ct_vote', voteId: 0n, originalDao: 'ct_first',
}), {
  wrapper: ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })}
    >
      {children}
    </QueryClientProvider>
  ),
});

beforeEach(() => {
  height = 1000;
  owner = 'ct_first';
  supply = 100n;
  applied = true;
  yes = 60n;
  voteReads = 0;
  voteReadsFail = false;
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

describe('useDaoVote while the page stays open', () => {
  const atHeight = async (next: number, rerender: () => void) => {
    height = next;
    rerender();
    await act(async () => {});
  };

  it('offers to apply a vote that reached its quorum after loading and then closed', async () => {
    applied = false;
    voteClose = 1010n;
    supply = 1000n;
    const { result, rerender } = renderVote();
    await waitFor(() => expect(result.current.status).toBe('open'));
    expect(result.current.tally?.turnoutPercent).toBe(6);

    yes = 200n;
    await atHeight(1001, rerender);
    expect(result.current.tally?.turnoutPercent).toBe(20);

    await atHeight(1010, rerender);
    expect(result.current.status).toBe('passed');
    expect(result.current.actions?.canApply).toBe(true);
  });

  it('follows the token supply after the vote closed, until its window ends', async () => {
    applied = false;
    voteClose = 900n;
    supply = 1000n;
    const { result, rerender } = renderVote();
    await waitFor(() => expect(result.current.status).toBe('failed'));

    supply = 600n;
    await atHeight(1001, rerender);
    expect(result.current.status).toBe('passed');

    await atHeight(900 + 960 + 1, rerender);
    expect(result.current.status).toBe('expired');
    const reads = voteReads;
    await atHeight(900 + 960 + 2, rerender);
    expect(voteReads).toBe(reads);
  });

  it('stops reading once the vote was applied', async () => {
    const { result, rerender } = renderVote();
    await waitFor(() => expect(result.current.status).toBe('applied'));
    const reads = voteReads;

    await atHeight(1001, rerender);

    expect(voteReads).toBe(reads);
  });

  it('keeps reading an applied vote until it shows what a withdrawal left', async () => {
    const { result, rerender } = renderVote();
    await waitFor(() => expect(result.current.actions?.canWithdraw).toBe(true));
    await waitFor(() => expect(result.current.status).toBe('applied'));

    voteReadsFail = true;
    await act(() => result.current.withdraw());
    expect(withdrawn).toBe(true);
    expect(result.current.actionLoading).toBe(false);
    expect(result.current.readFailed).toBe(true);

    await atHeight(1001, rerender);
    expect(result.current.readFailed).toBe(true);

    voteReadsFail = false;
    await atHeight(1002, rerender);
    expect(result.current.readFailed).toBe(false);
    expect(result.current.actions?.canWithdraw).toBe(false);
  });

  it('updates the DAO after an action even when the vote cannot be read', async () => {
    applied = false;
    const { result } = renderVote();
    await waitFor(() => expect(result.current.status).toBe('passed'));

    voteReadsFail = true;
    applied = true;
    await act(() => result.current.withdraw());

    expect(result.current.status).toBe('applied');
  });
});
