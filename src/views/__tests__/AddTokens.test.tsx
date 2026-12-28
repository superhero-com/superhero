import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import {
  matchRoutes, MemoryRouter, Route, Routes, useLocation,
} from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { middlewareResponse } from '@/__tests__/helpers/fakeMiddleware';
import { CONFIG } from '@/config';
import { routes } from '@/routes';
import AddTokens from '../AddTokens';
import Explore from '../Explore';

/** The pages that list tokens and pairs and lead on to adding liquidity. */
const mocks = vi.hoisted(() => ({
  sdk: {},
  onChain: {} as Record<string, bigint>,
  pairs: [] as unknown[],
}));
vi.mock('@/hooks', () => ({ useAeSdk: () => ({ activeAccount: 'ak_me', sdk: mocks.sdk }) }));
vi.mock('@/libs/dex', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/libs/dex')>(),
  initDexContracts: async () => ({ factory: {} }),
  // Only this token trades against AE.
  getPairAddress: async (_sdk: unknown, _factory: unknown, token: string, other: string) => (
    token === 'ct_pooled' && other === CONFIG.DEX_WAE ? 'ct_pair' : null
  ),
}));
vi.mock('@/libs/dexBackend', () => ({
  getListedTokens: async () => [
    {
      address: 'ct_listed', symbol: 'LISTED', name: 'Listed token', decimals: 6,
    },
    {
      address: 'ct_unowned', symbol: 'NONE', name: 'Not mine', decimals: 18,
    },
  ],
  getPairs: async () => mocks.pairs,
}));
vi.mock('@/libs/initializeContractTyped', () => ({
  initializeContractTyped: async (_sdk: unknown, { address }: { address: string }) => ({
    balance: async () => ({ decodedResult: mocks.onChain[address] }),
  }),
}));
vi.mock('@/components/explore/components/TokenListTable', () => ({ default: () => null }));
vi.mock('@/components/explore/hooks/useTokenList', () => ({ useTokenList: () => ({}) }));
vi.mock('@/components/explore/hooks/useTransactionList', () => ({ useTransactionList: () => ({}) }));

const Address = () => {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
};
function open(page: React.ReactElement) {
  render(
    <MemoryRouter initialEntries={['/start']}>
      <Routes>
        <Route path="/start" element={page} />
        <Route path="*" element={<Address />} />
      </Routes>
    </MemoryRouter>,
  );
}
/** The address a button led to, which must be one the app has a page for. */
function destination() {
  const address = screen.getByRole('status').textContent!;
  expect(matchRoutes(routes, address)!.at(-1)!.route.path).not.toBe('*');
  return address;
}
const rowOf = async (symbol: string) => (await screen.findByText(symbol)).closest('article')!;

let balances: unknown[];
let status: number;
beforeEach(() => {
  status = 200;
  balances = [
    {
      contract_id: 'ct_pooled', amount: 1_500_000n, decimals: 6, token_symbol: 'POOLED', token_name: 'Pooled token',
    },
    {
      contract_id: 'ct_lonely', amount: 25n * 10n ** 17n, decimals: 18, token_symbol: 'LONELY', token_name: 'Lonely token',
    },
    {
      contract_id: 'ct_spent', amount: 0, decimals: 18, token_symbol: 'SPENT', token_name: 'Spent token',
    },
    {
      contract_id: 'ct_null', amount: null, decimals: 18, token_symbol: 'NULL', token_name: 'Null token',
    },
  ];
  mocks.onChain = {};
  mocks.pairs = [];
  vi.stubGlobal('fetch', async (url: string) => middlewareResponse({
    data: url.includes('/accounts/ak_me/aex9/balances') ? balances : [], next: null,
  }, url, status));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('tokens to add liquidity for', () => {
  it('lists what the wallet holds, in whole tokens, and whether an AE pool exists', async () => {
    open(<AddTokens />);

    const pooled = within(await rowOf('POOLED'));
    expect(pooled.getByText('1.5 POOLED')).toBeInTheDocument();
    expect(await pooled.findByText('Exists')).toBeInTheDocument();
    const lonely = within(await rowOf('LONELY'));
    expect(lonely.getByText('2.5 LONELY')).toBeInTheDocument();
    expect(lonely.getByText('No AE pool found')).toBeInTheDocument();
    expect(screen.queryByText('SPENT')).not.toBeInTheDocument();
    expect(screen.queryByText('NULL')).not.toBeInTheDocument();
  });

  it('asks the chain when the middleware is down', async () => {
    status = 503;
    mocks.onChain = { ct_listed: 7_250_000n, ct_unowned: 0n };
    open(<AddTokens />);

    expect(within(await rowOf('LISTED')).getByText('7.25 LISTED')).toBeInTheDocument();
    expect(screen.queryByText('NONE')).not.toBeInTheDocument();
  });

  it('finds a token by symbol or address', async () => {
    open(<AddTokens />);
    await rowOf('POOLED');

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ct_LONE' } });
    expect(screen.getByText('LONELY')).toBeInTheDocument();
    expect(screen.queryByText('POOLED')).not.toBeInTheDocument();
  });

  it.each([
    ['adds to the pool of', 'POOLED', 'Add liquidity', '/defi/pool?from=AE&to=ct_pooled'],
    ['creates a pool for', 'LONELY', 'Create pool', '/defi/pool?from=AE&to=ct_lonely'],
    ['swaps', 'POOLED', 'Swap', '/defi/swap?from=AE&to=ct_pooled'],
  ])('%s a token', async (_, symbol, action, address) => {
    open(<AddTokens />);
    const row = within(await rowOf(symbol));

    fireEvent.click(await row.findByRole('link', { name: new RegExp(`^${action}$`, 'i') }));
    expect(destination()).toBe(address);
  });
});

describe('explored pairs', () => {
  it.each([
    ['Add', '/defi/pool?from=ct_a&to=ct_b'],
    ['Swap', '/defi/swap?from=ct_a&to=ct_b'],
  ])('%s opens the form with both tokens', async (action, address) => {
    mocks.pairs = [{
      address: 'ct_pair', token0: 'ct_a', token1: 'ct_b', token0Symbol: 'AAA', token1Symbol: 'BBB', transactions: 3,
    }];
    open(<Explore />);
    fireEvent.click(screen.getByRole('button', { name: 'Pools' }));

    await waitFor(() => expect(screen.getByText('AAA')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${action}$`, 'i') }));
    expect(destination()).toBe(address);
  });
});
