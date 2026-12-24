import { Contract } from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import { CONFIG } from '../../config';
import {
  ACI,
  ensurePairAllowanceForRouter,
  getPairInfo,
  getPairState,
  getRouterTokenAllowance,
  getTokenBalance,
} from '../dex';

const OWNER = 'ak_owner';
const TOKEN_X = 'ct_tokenX';
const TOKEN_Y = 'ct_tokenY';
const PAIR = 'ct_pairXY';
const ROUTER_ACCOUNT = CONFIG.DEX_ROUTER.replace('ct_', 'ak_');

/**
 * An AEX-9 token as the chain runs it: allowances are options, `create_allowance` refuses
 * an existing one and `change_allowance` refuses a missing one.
 */
function fakeAex9(balances: Record<string, bigint> = {}) {
  const allowances = new Map<string, bigint>();
  const transactions: string[] = [];
  const key = (from: string, spender: string) => `${from}>${spender}`;
  return {
    allowances,
    transactions,
    allowance: async ({ from_account: from, for_account: spender }: Record<string, string>) => (
      { decodedResult: allowances.get(key(from, spender)) }
    ),
    balance: async (owner: string) => ({ decodedResult: balances[owner] }),
    create_allowance: async (spender: string, value: bigint) => {
      if (allowances.has(key(OWNER, spender))) throw new Error('ALLOWANCE_ALREADY_EXISTENT');
      transactions.push('create_allowance');
      allowances.set(key(OWNER, spender), value);
    },
    change_allowance: async (spender: string, delta: bigint) => {
      const current = allowances.get(key(OWNER, spender));
      if (current === undefined) throw new Error('ALLOWANCE_NOT_EXISTENT');
      if (current + delta < 0n) throw new Error('NON_NEGATIVE_VALUE_REQUIRED');
      transactions.push('change_allowance');
      allowances.set(key(OWNER, spender), current + delta);
    },
  };
}

function fakePair({
  token0 = TOKEN_X, token1 = TOKEN_Y, reserve0 = 0n, reserve1 = 0n,
  totalSupply = 0n as bigint | Error, balances = {} as Record<string, bigint>,
} = {}) {
  return {
    ...fakeAex9(balances),
    token0: async () => ({ decodedResult: token0 }),
    token1: async () => ({ decodedResult: token1 }),
    get_reserves: async () => ({ decodedResult: { reserve0, reserve1 } }),
    total_supply: async () => {
      if (totalSupply instanceof Error) throw totalSupply;
      return { decodedResult: totalSupply };
    },
  };
}

const chain = new Map<string, { aci: unknown; contract: object }>();
const sdk = { getContext: () => ({}), getBalance: vi.fn() };
const factory = {
  get_pair: vi.fn(async (a: string, b: string) => ({
    decodedResult: [a, b].sort().join() === [TOKEN_X, TOKEN_Y].sort().join() ? PAIR : undefined,
  })),
};

function deploy<T extends object>(address: string, aci: unknown, contract: T) {
  chain.set(address, { aci, contract });
  return contract;
}

beforeEach(() => {
  chain.clear();
  vi.spyOn(Contract, 'initialize').mockImplementation(async ({ address, aci }: any) => {
    const deployed = chain.get(address);
    if (!deployed || deployed.aci !== aci) throw new Error(`no contract with that ACI at ${address}`);
    return deployed.contract as any;
  });
});

describe('reading a pair from the chain', () => {
  it('gives reserves in the order the caller named the tokens, whatever order the pair keeps', async () => {
    deploy(PAIR, ACI.Pair, fakePair({ reserve0: 900n, reserve1: 3n, totalSupply: 50n }));

    await expect(getPairInfo(sdk, factory, TOKEN_X, TOKEN_Y)).resolves.toEqual({
      pairAddress: PAIR, totalSupply: 50n, reserveA: 900n, reserveB: 3n,
    });
    await expect(getPairInfo(sdk, factory, TOKEN_Y, TOKEN_X)).resolves.toEqual({
      pairAddress: PAIR, totalSupply: 50n, reserveA: 3n, reserveB: 900n,
    });
  });

  it('reports no pair for tokens that have none', async () => {
    await expect(getPairInfo(sdk, factory, TOKEN_X, 'ct_unpaired')).resolves.toBeNull();
  });

  it('treats a failed pair lookup as no pair, unless asked to be strict', async () => {
    factory.get_pair.mockRejectedValueOnce(new Error('node unreachable'));
    await expect(getPairInfo(sdk, factory, TOKEN_X, TOKEN_Y)).resolves.toBeNull();

    factory.get_pair.mockRejectedValueOnce(new Error('node unreachable'));
    await expect(getPairInfo(sdk, factory, TOKEN_X, TOKEN_Y, true))
      .rejects.toThrow('node unreachable');
  });

  it('still gives the reserves when the LP supply cannot be read', async () => {
    deploy(PAIR, ACI.Pair, fakePair({
      reserve0: 1n, reserve1: 2n, totalSupply: new Error('out of gas'),
    }));
    await expect(getPairInfo(sdk, factory, TOKEN_X, TOKEN_Y)).resolves.toMatchObject({
      totalSupply: null, reserveA: 1n, reserveB: 2n,
    });
  });

  it('reads token order, reserves and LP supply as exact integers', async () => {
    const huge = 123456789012345678901234567n;
    deploy(PAIR, ACI.Pair, fakePair({
      token0: TOKEN_Y, token1: TOKEN_X, reserve0: huge, reserve1: huge + 1n, totalSupply: huge * 2n,
    }));
    await expect(getPairState(sdk, PAIR)).resolves.toEqual({
      token0: TOKEN_Y,
      token1: TOKEN_X,
      reserve0: huge,
      reserve1: huge + 1n,
      totalSupply: huge * 2n,
    });
  });
});

describe('letting the router spend LP tokens', () => {
  it('grants the amount needed when there is no allowance yet', async () => {
    const pair = deploy(PAIR, ACI.Pair, fakePair());
    await ensurePairAllowanceForRouter(sdk, PAIR, OWNER, 100n);
    expect(pair.allowances.get(`${OWNER}>${ROUTER_ACCOUNT}`)).toBe(100n);
    expect(pair.transactions).toEqual(['create_allowance']);
  });

  it('raises a smaller allowance to exactly the amount needed', async () => {
    const pair = deploy(PAIR, ACI.Pair, fakePair());
    pair.allowances.set(`${OWNER}>${ROUTER_ACCOUNT}`, 30n);
    await ensurePairAllowanceForRouter(sdk, PAIR, OWNER, 100n);
    expect(pair.allowances.get(`${OWNER}>${ROUTER_ACCOUNT}`)).toBe(100n);
    expect(pair.transactions).toEqual(['change_allowance']);
  });

  it('raises an allowance an earlier removal used up', async () => {
    const pair = deploy(PAIR, ACI.Pair, fakePair());
    pair.allowances.set(`${OWNER}>${ROUTER_ACCOUNT}`, 0n);
    await ensurePairAllowanceForRouter(sdk, PAIR, OWNER, 100n);
    expect(pair.allowances.get(`${OWNER}>${ROUTER_ACCOUNT}`)).toBe(100n);
  });

  it('sends no transaction when the allowance already covers the amount', async () => {
    const pair = deploy(PAIR, ACI.Pair, fakePair());
    pair.allowances.set(`${OWNER}>${ROUTER_ACCOUNT}`, 150n);
    await ensurePairAllowanceForRouter(sdk, PAIR, OWNER, 100n);
    await ensurePairAllowanceForRouter(sdk, PAIR, OWNER, 150n);
    expect(pair.allowances.get(`${OWNER}>${ROUTER_ACCOUNT}`)).toBe(150n);
    expect(pair.transactions).toEqual([]);
  });

  it('grants the allowance to the router it is given', async () => {
    const pair = deploy(PAIR, ACI.Pair, fakePair());
    await ensurePairAllowanceForRouter(sdk, PAIR, OWNER, 5n, 'ct_otherRouter');
    expect(pair.allowances.get(`${OWNER}>ak_otherRouter`)).toBe(5n);
    expect(pair.allowances.has(`${OWNER}>${ROUTER_ACCOUNT}`)).toBe(false);
  });
});

describe('token amounts held and allowed', () => {
  it('reads how much of a token the router may spend, zero when nothing was allowed', async () => {
    const token = deploy(TOKEN_X, ACI.AEX9, fakeAex9());
    await expect(getRouterTokenAllowance(sdk, TOKEN_X, OWNER)).resolves.toBe(0n);
    token.allowances.set(`${OWNER}>${ROUTER_ACCOUNT}`, 42n);
    await expect(getRouterTokenAllowance(sdk, TOKEN_X, OWNER)).resolves.toBe(42n);
  });

  it('reads AE from the account and tokens from their contract', async () => {
    sdk.getBalance.mockResolvedValueOnce('2000000000000000000');
    deploy(TOKEN_X, ACI.AEX9, fakeAex9({ [OWNER]: 7n }));
    await expect(getTokenBalance(sdk, 'AE', OWNER)).resolves.toBe(2000000000000000000n);
    await expect(getTokenBalance(sdk, TOKEN_X, OWNER)).resolves.toBe(7n);
    await expect(getTokenBalance(sdk, TOKEN_X, 'ak_stranger')).resolves.toBe(0n);
  });

  it('counts a balance it cannot read as zero instead of failing the caller', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sdk.getBalance.mockRejectedValueOnce(new Error('node unreachable'));
    await expect(getTokenBalance(sdk, 'AE', OWNER)).resolves.toBe(0n);
    await expect(getTokenBalance(sdk, 'ct_missing', OWNER)).resolves.toBe(0n);
  });
});
