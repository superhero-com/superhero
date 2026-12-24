import { act, renderHook, waitFor } from '@testing-library/react';
import { createStore } from 'jotai';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { middlewareResponse } from '@/__tests__/helpers/fakeMiddleware';
import { sdkWrapper } from '@/__tests__/helpers/sdkWrapper';
import { OpenAPI, type DexTokenDto, type PairDto } from '@/api/generated';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { useTokenBalances } from '@/components/dex/hooks/useTokenBalances';
import { CONFIG } from '@/config';
import { liquidityPositionValues } from '../../utils/liquidityPositionValues';
import { useLiquidityPositions } from '../useLiquidityPositions';

// Chain names are their own feature, looked up from the backend by useAccount.
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: undefined }) }));

const API = 'https://api.test';

const token = (address: string, symbol: string) => ({
  address, symbol, name: symbol, decimals: 18, pairs_count: 1, created_at: '', is_ae: false, listed: true,
});
const pair = (address: string, symbol0: string, symbol1: string): PairDto => ({
  address,
  token0: token(`ct_${symbol0}`, symbol0),
  token1: token(`ct_${symbol1}`, symbol1),
  transactions_count: 1,
  reserve0: '1000000000000000000000000',
  reserve1: '2000000000000000000000000',
  total_supply: '10000000000000000000000',
} as unknown as PairDto);

const PAIRS = [pair('ct_pairAB', 'A', 'B'), pair('ct_pairBC', 'B', 'C'), pair('ct_pairCD', 'C', 'D')];

// The hook caches balance loads per account for the whole module, so each test signs in anew.
let accounts = 0;
/** Base units per contract; null as the middleware sends it when `balance()` gives `None`. */
let held: Record<string, Record<string, bigint | null>>;
let pairsDown: boolean;
let balancesDown: boolean;

function serveNetwork(input: RequestInfo | URL) {
  const url = new URL(String(input));
  if (url.href.startsWith(`${API}/api/dex/pairs`)) {
    if (pairsDown) return new Response('{}', { status: 500, statusText: 'Internal Server Error' });
    return Response.json({ items: PAIRS, meta: { totalPages: 1 } });
  }
  if (url.href.startsWith(`${CONFIG.MIDDLEWARE_URL}/v2/aex9/account-balances/`)) {
    // As when the middleware's per-token balance calls run out of time.
    if (balancesDown) return middlewareResponse({ error: 'timeout' }, url.href, 503);
    const account = url.pathname.split('/').pop()!;
    const rows = Object.entries(held[account] ?? {})
      .map(([contract, amount]) => ({ contract_id: contract, amount, decimals: 18 }));
    return middlewareResponse({ data: rows, next: null }, url.href);
  }
  throw new Error(`unexpected request ${url.href}`);
}

function renderSignedIn<T>(account: string, hook: () => T, store = createStore()) {
  store.set(activeAccountAtom, account);
  const sdk = { getContext: () => ({}), getBalance: async () => '0' };
  return renderHook(hook, { wrapper: sdkWrapper(sdk, { store }) });
}

const openPool = (account: string, store?: ReturnType<typeof createStore>) => (
  renderSignedIn(account, useLiquidityPositions, store)
);

/** An account holding `amounts` of each contract, WAE included so no chain read is needed. */
function signIn(amounts: Record<string, bigint | null>) {
  accounts += 1;
  const account = `ak_liquidity${accounts}`;
  held[account] = { [CONFIG.DEX_WAE]: 0n, ...amounts };
  return account;
}

let originalBase: string;
beforeEach(() => {
  originalBase = OpenAPI.BASE;
  OpenAPI.BASE = API;
  held = {};
  pairsDown = false;
  balancesDown = false;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => serveNetwork(input)));
});

afterEach(() => {
  OpenAPI.BASE = originalBase;
});

describe('liquidity positions', () => {
  it('lists the pairs the account holds LP tokens of, and no others', async () => {
    const account = signIn({ ct_pairAB: 500n, ct_pairCD: 0n, ct_A: 7n });
    const { result } = openPool(account);

    await waitFor(() => expect(result.current.positions).toHaveLength(1));
    expect(result.current.positions[0]).toEqual({
      pair: PAIRS[0], token0: 'ct_A', token1: 'ct_B', balance: '500',
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('keeps a large LP balance exact, so its share shows and all of it can be withdrawn', async () => {
    const lp = 6170855094038597954340n;
    const account = signIn({ ct_pairBC: lp });
    const { result } = openPool(account);

    await waitFor(() => expect(result.current.positions).toHaveLength(1));
    const [position] = result.current.positions;
    expect(BigInt(position.balance)).toBe(lp);
    expect(liquidityPositionValues(position).sharePct).toMatch(/^61\.7085509403859795/);
  });

  it('reads a balance the middleware has no amount for as zero', async () => {
    const lp = 6170855094038597954340n;
    const account = signIn({ ct_pairAB: null, ct_pairBC: lp, ct_A: null });
    const tokenA = { address: 'ct_A', decimals: 18 } as DexTokenDto;
    const { result } = renderSignedIn(account, () => ({
      pool: useLiquidityPositions(),
      swap: useTokenBalances(tokenA, null),
    }));

    await waitFor(() => expect(result.current.pool.positions).toHaveLength(1));
    expect(result.current.pool.error).toBeNull();
    expect(BigInt(result.current.pool.positions[0].balance)).toBe(lp);
    expect(result.current.swap.balances.in).toBe('0');
  });

  it('shows the positions it saw last at once, then refreshes them', async () => {
    const account = signIn({ ct_pairAB: 500n });
    const first = openPool(account);
    await waitFor(() => expect(first.result.current.positions).toHaveLength(1));
    first.unmount();

    held[account] = { ...held[account], ct_pairAB: 0n, ct_pairBC: 9n };
    const { result } = openPool(account);
    expect(result.current.positions.map(({ pair: { address } }) => address)).toEqual(['ct_pairAB']);
    await waitFor(() => expect(result.current.positions.map(({ pair: { address } }) => address))
      .toEqual(['ct_pairBC']));
  });

  it('picks up a change at once when asked to refresh, as after a withdrawal', async () => {
    const account = signIn({ ct_pairAB: 500n });
    const { result } = openPool(account);
    await waitFor(() => expect(result.current.positions).toHaveLength(1));

    held[account] = { ...held[account], ct_pairAB: 200n };
    await act(() => result.current.refreshPositions());
    expect(result.current.positions[0].balance).toBe('200');
  });

  it('reports a failed load as an error, keeps the positions it has and stops loading', async () => {
    const account = signIn({ ct_pairAB: 500n });
    const { result } = openPool(account);
    await waitFor(() => expect(result.current.positions).toHaveLength(1));

    pairsDown = true;
    await act(() => result.current.refreshPositions());
    expect(result.current.error).toBeTruthy();
    expect(result.current.loading).toBe(false);
    expect(result.current.positions).toHaveLength(1);
  });

  it('keeps the positions it has when the middleware cannot list the balances', async () => {
    // WAE is then read from its contract, which this test does not fake.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const account = signIn({ ct_pairAB: 500n });
    const { result } = openPool(account);
    await waitFor(() => expect(result.current.positions).toHaveLength(1));

    balancesDown = true;
    await act(() => result.current.refreshPositions());
    expect(result.current.error).toBeTruthy();
    expect(result.current.positions.map(({ balance }) => balance)).toEqual(['500']);
  });

  it('loads nothing without a signed-in account', async () => {
    const { result } = openPool('');
    await act(async () => {});
    expect(result.current.positions).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
