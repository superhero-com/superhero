import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { useDaoVote } from '../useDaoVote';
import { daoErrorKey } from '../../utils/daoErrors';

const AK = 'ak_46WPtSJH9Mc1rNbRaWo6k2v6Bm8dc1FuCFxS2n6gFo7M27Ucu';
const OTHER = 'ak_2CQXoTZR9Le3T9GkQPjuBSNSKw6NUFXk1cEsHXaBWmJyPnPYSA';
const VOTE = 'ct_vote' as any;
// The account the wallet signs with, which can change before the page hears of it.
let signer: string | undefined;
let balances: Record<string, bigint>;
let allowances: Record<string, bigint>;

// The account is looked up again for every call, as the real SDK does.
type FakeSdk = { getContext: () => { onAccount: { address: string } } };
const makeSdk = () => ({
  _resolveAccount: () => ({ address: signer }),
  get address() { return signer; },
  getContext: ({ onAccount }: { onAccount?: object } = {}) => ({
    onAccount: onAccount ?? { get address() { return signer; } },
  }),
});
let sdk: ReturnType<typeof makeSdk>;

let account: string | undefined;
let voteToken: string;
let dao: Record<string, any>;
let voteFails: boolean;
let revokeError: Error | undefined;
let voteReads: number;
let daoInits: number;
let invalidated: unknown[];
// What was signed, by whom, in order.
let signed: unknown[][];
// Runs when the named call is made, such as to switch the wallet there.
let during: Record<string, (() => void) | undefined>;
// The contract the DAO lists under the vote's id when read at the moment of voting or applying.
let listed: string;
let salesRead: string[];
// Holds the vote read of this SDK back until it resolves.
let heldRead: { sdk: unknown; until: Promise<void> } | undefined;

vi.mock('@/hooks', () => ({
  useAeSdk: () => ({ sdk, currentBlockHeight: 150 }),
  useAccount: () => ({ activeAccount: account }),
}));
vi.mock('../useDao', () => ({ useDao: () => dao }));
vi.mock('../useDaoVotes', () => ({ useEarlierDaoVotes: () => ({ data: undefined }) }));
vi.mock('bctsl-sdk', async (importOriginal) => {
  const original = await importOriginal<typeof import('bctsl-sdk')>();
  const sign = (by: FakeSdk, name: string, ...args: unknown[]) => {
    signed.push([by.getContext().onAccount.address, name, ...args]);
    during[name]?.();
  };
  return {
    ...original,
    initFallBack: async (by: FakeSdk, sale: string) => {
      salesRead.push(sale);
      return {
        tokenContractInstance: async () => ({
          $options: { address: 'ct_token' },
          balance: async (of: string) => {
            during.balance?.();
            return { decodedResult: balances[of] };
          },
          allowance: async ({ from_account: from }: { from_account: string }) => {
            during.allowance?.();
            return { decodedResult: allowances[from] };
          },
          create_allowance: async (_for: string, amount: string) => sign(by, 'create_allowance', amount),
          change_allowance: async (_for: string, change: string) => sign(by, 'change_allowance', change),
        }),
        checkAndGetDAO: async () => ({
          state: async () => {
            during.daoState?.();
            return { vote_timeout: 960n, votes: new Map([[3n, [false, listed]]]) };
          },
          applyVoteSubject: async (id: bigint) => sign(by, 'apply', id),
        }),
      };
    },
    // The real Vote, whose `vote` first looks at the allowance and changes it.
    initDAOVote: async (by: FakeSdk, address: string, id: bigint) => {
      if (voteFails) throw new Error('Contract not found');
      return new original.Vote({
        $options: { address },
        get_state: async () => {
          voteReads += 1;
          const read = voteReads;
          if (heldRead?.sdk === by) await heldRead.until;
          return {
            decodedResult: {
              close_height: 200n,
              read,
              token: voteToken,
              vote_state: new Map([[true, 0n], [false, 0n]]),
              vote_accounts: new Map([[AK, [5n, true, false]]]),
            },
          };
        },
        revoke_vote: async () => {
          if (revokeError) throw revokeError;
          sign(by, 'revoke');
        },
        vote: async (option: boolean, stake: bigint) => sign(by, 'vote', option, stake),
        withdraw: async () => sign(by, 'withdraw'),
      } as any, id, by as any);
    },
  };
});

const daoState = (applied: boolean) => ({
  vote_timeout: 960n, votes: new Map([[3n, [applied, VOTE]]]),
});

function renderVote() {
  const client = new QueryClient();
  client.invalidateQueries = (async (filters: { queryKey: unknown }) => {
    invalidated.push(filters.queryKey);
  }) as any;
  return renderHook(() => useDaoVote({ tokenSaleAddress: 'ct_sale' as any, voteAddress: VOTE, voteId: 3n }), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

beforeEach(() => {
  account = AK;
  signer = AK;
  sdk = makeSdk();
  balances = { [AK]: 7n };
  allowances = {};
  during = {};
  heldRead = undefined;
  voteToken = 'ct_token';
  voteFails = false;
  revokeError = undefined;
  voteReads = 0;
  daoInits = 0;
  invalidated = [];
  signed = [];
  listed = VOTE;
  salesRead = [];
  dao = {
    state: daoState(false),
    tokenSupply: 1000n,
    loaded: true,
    init: async () => { daoInits += 1; },
    userTokenBalance: 5n,
  };
});

describe('useDaoVote', () => {
  it('gives the account its options from the vote and the DAO', async () => {
    const { result } = renderVote();
    await waitFor(() => expect(result.current.status).toBe('open'));

    expect(result.current.position).toEqual({ amount: 5n, agreed: true, withdrawn: false });
    expect(result.current.actions).toMatchObject({ canVote: false, canRevoke: true });
    expect(result.current.daoFailed).toBe(false);
  });

  it('takes the applied flag from the DAO state', async () => {
    dao.state = daoState(true);
    const { result } = renderVote();

    await waitFor(() => expect(result.current.status).toBe('applied'));
  });

  it('ignores the applied flag of another contract listed under the id', async () => {
    dao.state = { vote_timeout: 960n, votes: new Map([[3n, [true, 'ct_real']]]) };
    const { result } = renderVote();

    await waitFor(() => expect(result.current.status).toBe('open'));
  });

  it('keeps a failed wallet request for the page and still refreshes the vote', async () => {
    revokeError = new Error('Operation rejected by user');
    const { result } = renderVote();
    await waitFor(() => expect(result.current.actions?.canRevoke).toBe(true));

    await act(() => result.current.revokeVote());

    expect(result.current.actionError).toBe(revokeError);
    expect(result.current.actionLoading).toBe(false);
    expect(voteReads).toBe(2);
    expect(daoInits).toBe(1);
    expect(invalidated).toEqual([['dao-votes']]);
  });

  it('reports a vote that cannot be loaded instead of loading forever', async () => {
    voteFails = true;
    const { result } = renderVote();

    await waitFor(() => expect(result.current.readFailed).toBe(true));
    expect(result.current.voteState).toBeUndefined();
  });

  it('ignores the vote read through the SDK from before the wallet connected', async () => {
    let answer!: () => void;
    heldRead = { sdk, until: new Promise((resolve) => { answer = resolve; }) };
    const { result, rerender } = renderVote();
    await waitFor(() => expect(voteReads).toBe(1));

    sdk = makeSdk();
    rerender();
    await waitFor(() => expect(result.current.voteState).toMatchObject({ read: 2 }));
    await act(async () => answer());

    expect(result.current.voteState).toMatchObject({ read: 2 });
  });

  it('says when the DAO itself could not be loaded', async () => {
    dao = { ...dao, state: undefined };
    const { result } = renderVote();
    await waitFor(() => expect(result.current.voteState).toBeDefined());

    expect(result.current.status).toBeUndefined();
    expect(result.current.daoFailed).toBe(true);
  });
});

describe('useDaoVote acting on the vote in the link', () => {
  const renderLoaded = async () => {
    const rendered = renderVote();
    await waitFor(() => expect(rendered.result.current.voteState).toBeDefined());
    return rendered.result;
  };

  it('votes with the whole token balance of that moment once the DAO lists the contract', async () => {
    const result = await renderLoaded();

    await act(() => result.current.voteOption(true));

    expect(signed).toEqual([[AK, 'create_allowance', '7'], [AK, 'vote', true, 7n]]);
    expect(result.current.actionError).toBeUndefined();
  });

  // Both accounts could vote: the other one even has a large enough allowance already.
  it.each(['balance', 'allowance', 'create_allowance'])(
    'finishes the vote as the account that clicked when the wallet switches during %s',
    async (call) => {
      balances[OTHER] = 7n;
      allowances[OTHER] = 100n;
      during[call] = () => { signer = OTHER; };
      const result = await renderLoaded();

      await act(() => result.current.voteOption(true));

      expect(signed).toEqual([[AK, 'create_allowance', '7'], [AK, 'vote', true, 7n]]);
    },
  );

  it('keeps applying as the account that clicked', async () => {
    const result = await renderLoaded();
    during.daoState = () => { signer = OTHER; };

    await act(() => result.current.applyVote());

    expect(signed).toEqual([[AK, 'apply', 3n]]);
  });

  it('does nothing when the wallet already signs for another account than the page shows', async () => {
    const result = await renderLoaded();
    signer = OTHER;

    await act(() => result.current.withdraw());

    expect(daoErrorKey(result.current.actionError)).toBe('voting.errors.accountChanged');
    expect(signed).toEqual([]);
  });

  it('asks for no signature when the tokens are gone by then', async () => {
    balances = { [AK]: 0n };
    const result = await renderLoaded();

    await act(() => result.current.voteOption(true));

    expect(signed).toEqual([]);
    expect(daoInits).toBe(1);
  });

  it('applies the vote on the DAO that owns the sale at that moment', async () => {
    const result = await renderLoaded();

    await act(() => result.current.applyVote());

    expect(salesRead).toEqual(['ct_sale']);
    expect(signed).toEqual([[AK, 'apply', 3n]]);
  });

  it('refuses a listed vote that holds another token than the sale sells', async () => {
    voteToken = 'ct_other';
    const result = await renderLoaded();

    await act(() => result.current.voteOption(true));

    expect(daoErrorKey(result.current.actionError)).toBe('voting.errors.notListed');
    expect(signed).toEqual([]);
  });

  it('neither votes nor applies when the DAO lists another contract under the id', async () => {
    listed = 'ct_real';
    const result = await renderLoaded();

    await act(() => result.current.voteOption(true));
    expect(daoErrorKey(result.current.actionError)).toBe('voting.errors.notListed');
    await act(() => result.current.applyVote());

    expect(daoErrorKey(result.current.actionError)).toBe('voting.errors.notListed');
    expect(signed).toEqual([]);
  });

  it('checks the DAO when voting, so a vote newer than the loaded DAO state goes through', async () => {
    dao.state = { vote_timeout: 960n, votes: new Map() };
    const result = await renderLoaded();

    await act(() => result.current.voteOption(false));

    expect(signed.at(-1)).toEqual([AK, 'vote', false, 7n]);
  });

  it('still lets a voter withdraw from a vote the DAO does not list', async () => {
    listed = 'ct_real';
    const result = await renderLoaded();

    await act(() => result.current.withdraw());

    expect(signed).toEqual([[AK, 'withdraw']]);
  });
});
