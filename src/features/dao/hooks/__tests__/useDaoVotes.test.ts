import { createElement, type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { saleDao } from '../../utils/saleDao';
import {
  daoVotesQueryKey, fetchDaoVotes, useDaoVotes, withStatus,
} from '../useDaoVotes';

// A fake chain: the sale's DAO, its vote list and each vote contract's state, keyed by address.
let daoVotes: Map<bigint, [boolean, string]>;
let voteStates: Record<string, { close_height: bigint; vote_state: Map<boolean, bigint> }>;
let reads: string[];
let salesRead: string[];
// Vote contracts whose reads fail, and the most reads that ran at once.
let unreachable: Set<string>;
let running: number;
let mostRunning: number;
let tokenRead: boolean;
// Holds vote reads back until it resolves.
let gate: Promise<void> | undefined;

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ staticAeSdk: {}, currentBlockHeight: 250 }),
}));

vi.mock('bctsl-sdk', async (importOriginal) => {
  const saleDaoNow = {
    state: async () => ({ vote_timeout: 960n, votes: daoVotes }),
    tokenContractInstance: async () => {
      tokenRead = true;
      return { total_supply: async () => ({ decodedResult: 1000n }) };
    },
  };
  return {
    ...(await importOriginal<object>()),
    initFallBack: async (_sdk: unknown, sale: string) => {
      salesRead.push(sale);
      return { checkAndGetDAO: async () => saleDaoNow };
    },
    initDAOVote: async (_sdk: unknown, address: string) => ({
      state: async () => {
        reads.push(address);
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await gate;
        running -= 1;
        if (unreachable.has(address)) throw new Error('node unreachable');
        return voteStates[address];
      },
    }),
  };
});

const vote = (close: number, yes = 0n) => ({
  close_height: BigInt(close), vote_state: new Map([[true, yes], [false, 0n]]),
});
const SDK = {} as any;
const SALE = 'ct_sale' as any;
const fetchSaleVotes = async () => fetchDaoVotes(SDK, await saleDao(SDK, SALE));

beforeEach(() => {
  daoVotes = new Map([[0n, [true, 'ct_v0']], [1n, [false, 'ct_v1']], [2n, [false, 'ct_v2']]]);
  voteStates = { ct_v0: vote(100, 500n), ct_v1: vote(200), ct_v2: vote(300) };
  reads = [];
  salesRead = [];
  tokenRead = false;
  unreachable = new Set();
  running = 0;
  mostRunning = 0;
  gate = undefined;
});

describe('fetchDaoVotes', () => {
  it('reads every vote, newest first, with its apply flag and the DAO apply window', async () => {
    const data = await fetchSaleVotes();

    expect(data.votes.map((v) => [v.id, v.address, v.applied])).toEqual([
      [2n, 'ct_v2', false], [1n, 'ct_v1', false], [0n, 'ct_v0', true],
    ]);
    expect(data.voteTimeout).toBe(960);
    expect(data.tokenSupply).toBe(1000n);
  });

  it('reads the DAO that owns the sale now, so it follows a passed ChangeDAO vote', async () => {
    await fetchSaleVotes();

    expect(salesRead).toEqual([SALE]);
  });

  it('does not read the token for a DAO without votes', async () => {
    daoVotes = new Map();

    expect(await fetchSaleVotes()).toEqual({
      voteTimeout: 960, tokenSupply: undefined, votes: [], missing: [],
    });
    expect(tokenRead).toBe(false);
  });

  it('reads five votes at a time', async () => {
    const ids = Array.from({ length: 12 }, (_, id) => id);
    daoVotes = new Map(ids.map((id): [bigint, [boolean, string]] => [BigInt(id), [false, `ct_v${id}`]]));
    voteStates = Object.fromEntries(ids.map((id) => [`ct_v${id}`, vote(100)]));

    expect((await fetchSaleVotes()).votes).toHaveLength(12);
    expect(mostRunning).toBe(5);
  });

  it('keeps the votes it could read when one fails', async () => {
    unreachable.add('ct_v1');
    const data = await fetchSaleVotes();

    expect(data.votes.map((v) => v.address)).toEqual(['ct_v2', 'ct_v0']);
    expect(data.missing).toEqual([[1n, [false, 'ct_v1']]]);
  });
});

describe('withStatus', () => {
  it('waits for the block height', async () => {
    expect(withStatus(await fetchSaleVotes(), null)).toEqual([]);
    expect(withStatus(undefined, 150)).toEqual([]);
  });

  it('gives each vote its status at the height', async () => {
    const votes = withStatus(await fetchSaleVotes(), 250);

    expect(votes.map((v) => [v.address, v.status])).toEqual([
      ['ct_v2', 'open'], ['ct_v1', 'failed'], ['ct_v0', 'applied'],
    ]);
  });
});

const render = <T>(hook: () => T) => {
  const client = new QueryClient();
  return {
    client,
    ...renderHook(hook, {
      wrapper: ({ children }: { children: ReactNode }) => (
        createElement(QueryClientProvider, { client }, children)
      ),
    }),
  };
};

describe('useDaoVotes', () => {
  it('retries only the votes that could not be read', async () => {
    unreachable.add('ct_v1');
    const { result } = render(() => useDaoVotes(SALE));
    await waitFor(() => expect(result.current.missingCount).toBe(1));
    expect(result.current.votes.map((v) => v.address)).toEqual(['ct_v2', 'ct_v0']);

    unreachable.clear();
    reads = [];
    act(() => result.current.retryMissing());

    await waitFor(() => expect(result.current.missingCount).toBe(0));
    expect(result.current.votes.map((v) => v.address)).toEqual(['ct_v2', 'ct_v1', 'ct_v0']);
    expect(reads).toEqual(['ct_v1']);
  });

  it('does not add a vote of a replaced DAO to the list of the new one', async () => {
    unreachable.add('ct_v1');
    const { result, client } = render(() => useDaoVotes(SALE));
    await waitFor(() => expect(result.current.missingCount).toBe(1));

    unreachable.clear();
    let answer!: () => void;
    gate = new Promise((resolve) => { answer = resolve; });
    act(() => result.current.retryMissing());
    // The new DAO counts its votes from 0 again, and one of the same id can't be read either.
    act(() => {
      client.setQueryData(daoVotesQueryKey(SALE), {
        voteTimeout: 960, votes: [], missing: [[1n, [false, 'ct_new1']]],
      });
    });
    await act(async () => answer());
    await waitFor(() => expect(client.isMutating()).toBe(0));

    expect(client.getQueryData(daoVotesQueryKey(SALE)))
      .toMatchObject({ votes: [], missing: [[1n, [false, 'ct_new1']]] });
  });
});
