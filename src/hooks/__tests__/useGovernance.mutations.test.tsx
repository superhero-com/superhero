import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { AccountChangedError } from '@/utils/pinSigner';
import { useGovernance } from '../useGovernance';

const mocks = vi.hoisted(() => ({
  account: 'ak_first',
  vote: vi.fn(),
  event: vi.fn(),
  overview: vi.fn(),
  votedOption: vi.fn(),
  // Who each contract was set up to sign as.
  signers: [] as (string | undefined)[],
  walletAccount: 'ak_first',
}));
vi.mock('../useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: mocks.account,
    sdk: {
      _resolveAccount: () => ({ address: mocks.walletAccount }),
      getContext: (options = {}) => options,
    },
  }),
}));
vi.mock('@aeternity/aepp-sdk', async (original) => ({
  ...await original<object>(),
  Contract: {
    initialize: async ({ onAccount }: { onAccount?: { address: string } }) => {
      mocks.signers.push(onAccount?.address);
      return {
        vote: mocks.vote,
        voted_option: mocks.votedOption,
        revoke_vote: async () => {},
        delegate: async () => {},
        revoke_delegation: async () => {},
      };
    },
  },
}));
vi.mock('@/api/governance', () => ({
  GovernanceApi: { submitContractEvent: mocks.event, getPollOverview: mocks.overview },
}));
vi.mock('@/lib/journey', () => ({ track: vi.fn() }));

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

beforeEach(() => {
  mocks.account = 'ak_first';
  mocks.walletAccount = 'ak_first';
  mocks.signers.length = 0;
  mocks.votedOption.mockReset().mockImplementation(async (account: string) => ({
    decodedResult: { ak_first: 2n, ak_second: 7n }[account],
  }));
  mocks.vote.mockReset().mockResolvedValue({ decodedResult: undefined });
  mocks.event.mockReset().mockResolvedValue(undefined);
  mocks.overview.mockReset().mockResolvedValue({
    pollState: { vote_options: {}, votes: {} },
    stakesForOption: [],
    voteCount: 2,
  });
});

describe('governance transaction completion', () => {
  const ballot = (account: string) => ['governance', 'myVote', 'ct_poll', account];

  it('completes after successful mining even while the indexer is unavailable', async () => {
    const { client, wrapper } = setup();
    mocks.event.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useGovernance().useSubmitVote(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ pollAddress: 'ct_poll', option: 7 }); });
    expect(mocks.vote).toHaveBeenCalledWith(7, { waitMined: true, confirm: false });
    expect(client.getQueryData(ballot('ak_first'))).toBe(7);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('does not report success or change the ballot on a mined revert', async () => {
    const { client, wrapper } = setup();
    client.setQueryData(ballot('ak_first'), 2);
    mocks.vote.mockRejectedValue(new Error('Contract reverted'));
    const { result } = renderHook(() => useGovernance().useSubmitVote(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ pollAddress: 'ct_poll', option: 7 })).rejects.toThrow('Contract reverted');
    });
    expect(client.getQueryData(ballot('ak_first'))).toBe(2);
    expect(mocks.event).not.toHaveBeenCalled();
  });

  it('updates the signing account when the wallet changes during mining', async () => {
    const { client, wrapper } = setup();
    let mined!: () => void;
    mocks.vote.mockImplementation(() => new Promise<void>((resolve) => { mined = resolve; }));
    mocks.event.mockImplementation(() => new Promise(() => {}));
    client.setQueryData(ballot('ak_first'), 2);
    client.setQueryData(ballot('ak_second'), null);
    const { result, rerender } = renderHook(() => useGovernance().useSubmitVote(), { wrapper });
    act(() => result.current.mutate({ pollAddress: 'ct_poll', option: 7 }));
    await waitFor(() => expect(mocks.vote).toHaveBeenCalled());
    mocks.account = 'ak_second';
    mocks.walletAccount = 'ak_second';
    rerender();
    await act(async () => { mined(); });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(ballot('ak_first'))).toBe(7);
    expect(client.getQueryData(ballot('ak_second'))).toBeNull();
  });

  it.each([
    ['vote', 'useSubmitVote', { pollAddress: 'ct_poll', option: 7 }],
    ['revoke', 'useRevokeVote', 'ct_poll'],
    ['delegate', 'useSetDelegation', 'ak_friend'],
    ['revoke the delegation', 'useRevokeDelegation', undefined],
  ] as const)('signs only as the account on screen: %s', async (_, hook, variables) => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useGovernance()[hook]() as any, { wrapper });
    await act(() => result.current.mutateAsync(variables));
    expect(mocks.signers).toEqual(['ak_first']);

    mocks.walletAccount = 'ak_second';
    await act(async () => {
      await expect(result.current.mutateAsync(variables)).rejects.toThrow(AccountChangedError);
    });
    expect(mocks.signers).toEqual(['ak_first']);
  });

  it('keeps the mined vote when a ballot read from before it answers late', async () => {
    const { client, wrapper } = setup();
    let answer!: (result: { decodedResult: undefined }) => void;
    mocks.votedOption.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { result } = renderHook(() => {
      const governance = useGovernance();
      return { ballot: governance.useMyVote('ct_poll'), submit: governance.useSubmitVote() };
    }, { wrapper });
    await waitFor(() => expect(mocks.votedOption).toHaveBeenCalled());

    await act(() => result.current.submit.mutateAsync({ pollAddress: 'ct_poll', option: 7 }));
    await act(async () => answer({ decodedResult: undefined }));

    expect(client.getQueryData(ballot('ak_first'))).toBe(7);
    await waitFor(() => expect(result.current.ballot.data).toBe(7));
  });
});

describe('poll reads', () => {
  it('takes each account\'s vote from the poll contract', async () => {
    const { wrapper } = setup();
    const { result, rerender } = renderHook(() => useGovernance().useMyVote('ct_poll'), { wrapper });
    await waitFor(() => expect(result.current.data).toBe(2));
    mocks.account = 'ak_second';
    rerender();
    await waitFor(() => expect(result.current.data).toBe(7));
    mocks.account = 'ak_third';
    rerender();
    await waitFor(() => expect(result.current.data).toBeNull());
  });

  it('asks the governance server once for a poll and its results', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => {
      const governance = useGovernance();
      return { poll: governance.usePoll('ct_poll'), results: governance.usePollResults('ct_poll') };
    }, { wrapper });
    await waitFor(() => expect(result.current.results.data?.totalVotes).toBe(2));
    expect(result.current.poll.data).toBeDefined();
    expect(mocks.overview).toHaveBeenCalledTimes(1);
  });
});
