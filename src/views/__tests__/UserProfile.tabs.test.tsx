import { encode, Encoding } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import {
  Link, MemoryRouter, Route, Routes,
} from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import UserProfile from '@/views/UserProfile';

/**
 * The trades and holdings of a profile, with the real page, tables and API client. Only the
 * network is fake. Like the live one, it answers a trades request without an account with
 * everyone's trades.
 */
const ALICE = 'ak_2bhQHRQCzfgiw5QYnNmoFiza9ZZ4iSQCrEG46pJjZfXRQ7P9x8';
const BOB = 'ak_2gRYBK9pjUwB7AmAn45enyZy38fQUSgYHRPiTJnDYj8iJuJ4NG';
/** For one test only: names are looked up in a queue the tests share. */
const CAROL = encode(new Uint8Array(32).fill(7), Encoding.AccountAddress);

vi.mock('@/hooks/useSocialGraph', () => ({
  useSocialGraphCounts: () => ({ data: undefined, countsStatus: 'idle' }),
}));
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ canEdit: false }) }));
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => ({ activeAccount: undefined }) }));
vi.mock('@/hooks/useXLinkChanges', () => ({ usePendingXLinkChange: () => null }));
vi.mock('@/features/social/components/ProfileHeaderCard', () => ({ default: () => null }));
vi.mock('@/components/Account/AccountPortfolio', () => ({
  default: ({ address }: { address: string }) => <section aria-label="Portfolio">{address}</section>,
}));
vi.mock('@/components/Account/AccountFeed', () => ({ default: () => null }));
vi.mock('@/components/modals/ProfileEditModal', () => ({ default: () => null }));

type Page = { items: unknown[]; status?: number };
const server = {
  trades: {} as Record<string, unknown[]>,
  holdings: {} as Record<string, unknown[]>,
  status: 200,
  name: (() => new Response(null, { status: 404 })) as () => Response | Promise<Response>,
  newestNames: {} as Record<string, string>,
  requests: [] as URL[],
  delay: undefined as Promise<void> | undefined,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});
function paged({ items, status }: Page, query: URLSearchParams) {
  const page = Number(query.get('page') ?? 1);
  const limit = Number(query.get('limit') ?? 10);
  const shown = items.slice((page - 1) * limit, page * limit);
  return json({
    items: shown,
    meta: {
      totalItems: items.length,
      itemCount: shown.length,
      itemsPerPage: limit,
      totalPages: Math.ceil(items.length / limit),
      currentPage: page,
    },
  }, status);
}

async function respond(url: URL) {
  server.requests.push(url);
  await server.delay;
  const { pathname, searchParams } = url;
  if (pathname.includes('/v3/names/')) return server.name();
  if (pathname === '/api/accounts/chain-names') return json(server.newestNames);
  if (pathname === '/api/transactions') {
    const account = searchParams.get('account_address');
    return paged({
      items: account ? server.trades[account] ?? [] : Object.values(server.trades).flat(),
      status: server.status,
    }, searchParams);
  }
  const holder = pathname.match(/^\/api\/accounts\/(.+)\/tokens$/)?.[1];
  if (holder) {
    const items = [...server.holdings[holder] ?? []] as { balance: string }[];
    items.sort((a, b) => Number(b.balance) - Number(a.balance));
    if (searchParams.get('order_direction') === 'ASC') items.reverse();
    return paged({ items, status: server.status }, searchParams);
  }
  return paged({ items: [] }, searchParams);
}

/** Rows as the API sends them. */
const trade = (token: string, id = token) => ({
  id,
  tx_hash: `th_${id}`,
  tx_type: 'buy',
  volume: '256414.63',
  amount: { ae: '19.999999711171165318', usd: '0.0605' },
  unit_price: { ae: '0.00007799866845027979', usd: '2.36e-7' },
  created_at: '2026-12-01T10:00:00.000Z',
  token: { name: token, address: `ct_${token}` },
});
const holding = (token: string, balance: string, ae = '0.002') => ({
  balance,
  token: {
    name: token, address: `ct_${token}`, decimals: '18', price_data: { ae, usd: '0.00001' },
  },
});
const resolvesTo = (account: string) => json({
  name: 'someone.chain', active: true, pointers: [{ key: 'account_pubkey', id: account }],
});

function open(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <JotaiProvider store={createStore()}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Link to={`/users/${BOB}?tab=transactions`}>Bob&apos;s trades</Link>
          <Link to={`/users/${BOB}?tab=owned`}>Bob&apos;s holdings</Link>
          <Routes>
            <Route path="/users/:address" element={<UserProfile standalone={false} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </JotaiProvider>,
  );
  return queryClient;
}
const tokenLink = (token: string) => screen.queryAllByRole('link', { name: `#${token}` })[0] ?? null;
/** Whether an amount is on screen. The number and its unit are separate elements. */
const shows = (amount: string) => screen.queryAllByText(
  (_, element) => element!.textContent === amount,
).length > 0;
const requestsTo = (path: string) => server.requests.filter(({ pathname }) => pathname === path);
const portfolios = () => screen.queryAllByRole('region', { name: 'Portfolio' })
  .map(({ textContent }) => textContent);

beforeEach(() => {
  // Names looked up before are kept there.
  window.localStorage.clear();
  Object.assign(server, {
    trades: { [ALICE]: [trade('ALICECOIN')], [BOB]: [trade('BOBCOIN')] },
    holdings: { [ALICE]: [holding('ALICECOIN', '5e+20')], [BOB]: [holding('BOBCOIN', '1e+18')] },
    status: 200,
    name: () => new Response(null, { status: 404 }),
    newestNames: {},
    requests: [],
    delay: undefined,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => respond(
    new URL(input instanceof Request ? input.url : String(input), 'http://localhost'),
  ));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the page of a profile', () => {
  it('has one portfolio card, for the profile on screen', async () => {
    open(`/users/${ALICE}`);
    fireEvent.click(await screen.findByRole('button', { name: /^Activity/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Portfolio$/ }));
    await waitFor(() => expect(tokenLink('ALICECOIN')).not.toBeNull());
    expect(portfolios()).toEqual([ALICE]);

    fireEvent.click(screen.getByRole('link', { name: "Bob's holdings" }));
    await waitFor(() => expect(tokenLink('BOBCOIN')).not.toBeNull());
    expect(portfolios()).toEqual([BOB]);
  });

  it('asks for everything by account, once a .chain name is resolved', async () => {
    let answer!: (response: Response) => void;
    server.name = () => new Promise((resolve) => { answer = resolve; });
    open('/users/someone.chain?tab=transactions');
    await waitFor(() => expect(answer).toBeDefined());
    expect(screen.getByRole('status')).toBeInTheDocument();

    answer(resolvesTo(BOB));
    await waitFor(() => expect(tokenLink('BOBCOIN')).not.toBeNull());
    expect(await screen.findByRole('button', { name: /^Posts$/ })).toBeInTheDocument();
    expect(tokenLink('ALICECOIN')).toBeNull();
    expect(server.requests.map(String).filter((url) => url.includes('someone.chain')))
      .toEqual([expect.stringContaining('/v3/names/someone.chain')]);
    expect(requestsTo('/api/transactions').map(({ searchParams }) => searchParams.get('account_address')))
      .toEqual([BOB]);
  });

  it('stays open when the account turns out to have a newer name', async () => {
    server.trades[CAROL] = [trade('CAROLCOIN')];
    const answers = [resolvesTo(CAROL)];
    server.name = () => answers.shift() ?? new Promise(() => {});
    server.newestNames = { [CAROL]: 'newer.chain' };
    open('/users/someone.chain?tab=transactions');
    await waitFor(() => expect(tokenLink('CAROLCOIN')).not.toBeNull());

    // The name on file for the account is now the newer one, so this one is looked up again.
    await waitFor(() => expect(
      server.requests.filter(({ pathname }) => pathname.includes('/v3/names/')),
    ).toHaveLength(2));
    expect(tokenLink('CAROLCOIN')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Portfolio' }));
    expect(portfolios()).toEqual([CAROL]);
  });

  it('can look a name up again after that failed', async () => {
    server.name = () => new Response(null, { status: 503 });
    open('/users/someone.chain?tab=transactions');
    expect(await screen.findByText("Couldn't look up someone.chain")).toBeInTheDocument();

    server.name = () => resolvesTo(BOB);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(tokenLink('BOBCOIN')).not.toBeNull());
  });

  it.each([
    ['trades', 'transactions', 'No activity yet'],
    ['holdings', 'owned', 'No token holdings'],
  ])('tells %s that failed to load from having none', async (tab, param, none) => {
    server.trades[ALICE] = [];
    server.holdings[ALICE] = [];
    open(`/users/${ALICE}?tab=${param}`);
    expect(await screen.findByText(none)).toBeInTheDocument();

    server.status = 500;
    fireEvent.click(screen.getByRole('link', { name: `Bob's ${tab}` }));
    expect(await screen.findByText("Couldn't load this tab")).toBeInTheDocument();
    expect(screen.queryByText(none)).not.toBeInTheDocument();
    expect(portfolios()).toEqual(param === 'owned' ? [BOB] : []);

    server.status = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(tokenLink('BOBCOIN')).not.toBeNull());
  });

  it.each(['transactions', 'owned'])('keeps the rows of ?tab=%s when refreshing them fails', async (param) => {
    const queryClient = open(`/users/${ALICE}?tab=${param}`);
    await waitFor(() => expect(tokenLink('ALICECOIN')).not.toBeNull());

    server.status = 500;
    await act(() => queryClient.refetchQueries({ queryKey: ['DataTable'], type: 'active' }));
    await waitFor(() => expect(
      queryClient.getQueryCache().findAll({ queryKey: ['DataTable'], type: 'active' })
        .map(({ state }) => state.status),
    ).toEqual(['error']));
    // The table learns of the failure a moment after the cache does.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(tokenLink('ALICECOIN')).not.toBeNull();
  });

  it.each([
    ['transactions', '/api/transactions'],
    ['owned', `/api/accounts/${ALICE}/tokens`],
  ])('loads the first page of ?tab=%s once', async (param, path) => {
    open(`/users/${ALICE}?tab=${param}`);
    await waitFor(() => expect(tokenLink('ALICECOIN')).not.toBeNull());

    // The number on the Holdings tab comes from a request of its own, for a single row.
    const pages = requestsTo(path).filter(({ searchParams }) => searchParams.get('limit') !== '1');
    expect(pages).toHaveLength(1);
  });
});

describe('trades of a profile', () => {
  it('shows what was traded and for how much, and opens the transaction', async () => {
    open(`/users/${ALICE}?tab=transactions`);

    await waitFor(() => expect(tokenLink('ALICECOIN')).toHaveAttribute('href', '/trends/tokens/ALICECOIN'));
    expect(tokenLink('BOBCOIN')).toBeNull();
    expect(screen.getByText('BUY')).toBeInTheDocument();
    expect(screen.getByText('256.41K')).toBeInTheDocument();
    expect(shows('20.00AE')).toBe(true);
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(screen.getByTitle('Click to view in explorer'));
    expect(String(opened.mock.lastCall![0])).toContain('th_ALICECOIN');
  });

  it("does not show one person's trades, or page, on the next person's profile", async () => {
    server.trades[ALICE] = Array.from({ length: 12 }, (_, i) => trade(`ALICE-${i + 1}`));
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    open(`/users/${ALICE}?tab=transactions`);
    await waitFor(() => expect(tokenLink('ALICE-1')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(tokenLink('ALICE-12')).not.toBeNull());

    server.delay = held;
    fireEvent.click(screen.getByRole('link', { name: "Bob's trades" }));
    expect(tokenLink('ALICE-12')).toBeNull();

    answer();
    await waitFor(() => expect(tokenLink('BOBCOIN')).not.toBeNull());
  });
});

describe('holdings of a profile', () => {
  it('shows the balance in whole tokens and what it is worth', async () => {
    open(`/users/${ALICE}?tab=owned`);

    await waitFor(() => expect(tokenLink('ALICECOIN')).toHaveAttribute('href', '/trends/tokens/ALICECOIN'));
    expect(shows('500')).toBe(true);
    expect(shows('1.00AE')).toBe(true);
  });

  it('starts with the largest balance and turns around on demand', async () => {
    server.holdings[ALICE] = [holding('SMALL', '1e+18'), holding('LARGE', '9.09084337e+24')];
    open(`/users/${ALICE}?tab=owned`);
    const order = () => screen.getAllByRole('link', { name: /^#(SMALL|LARGE)$/ })
      .map(({ textContent }) => textContent).filter((name, i, all) => all.indexOf(name) === i);

    await waitFor(() => expect(order()).toEqual(['#LARGE', '#SMALL']));
    fireEvent.click(screen.getByRole('button', { name: /balance/i }));
    await waitFor(() => expect(order()).toEqual(['#SMALL', '#LARGE']));
  });

  it("does not show one person's holdings on the next person's profile", async () => {
    open(`/users/${ALICE}?tab=owned`);
    await waitFor(() => expect(tokenLink('ALICECOIN')).not.toBeNull());

    fireEvent.click(screen.getByRole('link', { name: "Bob's holdings" }));
    expect(tokenLink('ALICECOIN')).toBeNull();
    await waitFor(() => expect(tokenLink('BOBCOIN')).not.toBeNull());
  });

  it('opens from its tab', async () => {
    open(`/users/${ALICE}`);
    fireEvent.click(await screen.findByRole('button', { name: /^Portfolio$/ }));

    await waitFor(() => expect(tokenLink('ALICECOIN')).not.toBeNull());
    expect(screen.queryByText('No token holdings')).not.toBeInTheDocument();
  });
});
