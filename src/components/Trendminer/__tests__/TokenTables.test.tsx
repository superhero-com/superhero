import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import TokenHolders from '../TokenHolders';
import TokenTrades from '../TokenTrades';

/** The trades and holders of a token, over a fake network with rows as the API sends them. */
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => ({ activeAccount: undefined }) }));
vi.mock('@/@components/Address/AddressAvatarWithChainName', () => {
  const Address = ({ address }: { address: string }) => <span>{address}</span>;
  return { default: Address, AddressAvatarWithChainName: Address };
});

const TOKEN = {
  name: 'WORD-CRAFT',
  symbol: 'WORD-CRAFT',
  sale_address: 'ct_sale',
  create_tx_hash: 'th_created',
  decimals: '18',
  // The API sends large numbers in this form as well as in full.
  total_supply: '2e+26',
  price_data: { ae: '0.005' },
} as unknown as TokenDto;

const trade = (id: string, fields = {}) => ({
  id,
  tx_hash: `th_${id}`,
  sale_address: 'ct_sale',
  tx_type: 'sell',
  address: `ak_${id}`,
  volume: '5000000',
  amount: { ae: '29294.206846569185433551', usd: '89.84064532533224065' },
  unit_price: { ae: '0.00585884136931383709', usd: '0.0000179681290650664' },
  created_at: '2026-12-01T10:00:00.000Z',
  ...fields,
});
const holder = (id: string, balance: string) => ({
  id: `${id}_ct`, address: `ak_${id}`, balance,
});

let rows: unknown[];
let status: number;
let requests: URL[];
beforeEach(() => {
  rows = [];
  status = 200;
  requests = [];
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'http://localhost');
    requests.push(url);
    const page = Number(url.searchParams.get('page') ?? 1);
    const limit = Number(url.searchParams.get('limit') ?? 10);
    const body = url.searchParams.get('tx_hash') === 'th_created'
      ? trade('created', { tx_type: 'create_community', address: 'ak_creator' })
      : {
        items: rows.slice((page - 1) * limit, page * limit),
        meta: {
          totalItems: rows.length, totalPages: Math.ceil(rows.length / limit), currentPage: page,
        },
      };
    return new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    });
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

function show(table: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{table}</MemoryRouter>
    </QueryClientProvider>,
  );
}
/** Whether an amount is on screen. The number and its unit are separate elements. */
const shows = (amount: string) => screen.queryAllByText(
  (_, element) => element!.textContent === amount,
).length > 0;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe.each([
  [
    'trades', <TokenTrades token={TOKEN} />, (id: string) => trade(id),
    /trades will appear/i, /couldn’t load activity/i, '/api/transactions?token_address=ct_sale',
  ],
  [
    'holders', <TokenHolders token={TOKEN} />, (id: string) => holder(id, '1e+24'),
    /no token holders found/i, /failed to load/i, '/api/tokens/ct_sale/holders?',
  ],
])('the %s of a token', (_, table, row, empty, failed, address) => {
  it('are asked for by its address', async () => {
    rows = [row('1')];
    show(table);
    expect((await screen.findAllByText('ak_1')).length).toBeGreaterThan(0);

    const lists = requests.map(({ pathname, search }) => pathname + search)
      .filter((url) => !url.startsWith('/api/profile-media/'));
    expect(lists).toEqual([expect.stringContaining(address)]);
  });

  it('come a page at a time', async () => {
    rows = Array.from({ length: 12 }, (__, i) => row(String(i + 1)));
    show(table);
    expect((await screen.findAllByText('ak_1')).length).toBeGreaterThan(0);
    expect(screen.queryByText('ak_11')).not.toBeInTheDocument();
    expect(screen.getByText(/1 to 10 of 12|1-10 of 12|1–10/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    click('Next');
    expect((await screen.findAllByText('ak_12')).length).toBeGreaterThan(0);
    expect(screen.queryByText('ak_1')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('are not said to be none when they fail to load', async () => {
    rows = [row('1')];
    status = 500;
    show(table);
    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(screen.queryByText(empty)).not.toBeInTheDocument();

    status = 200;
    click('Retry');
    expect((await screen.findAllByText('ak_1')).length).toBeGreaterThan(0);
    expect(screen.queryByText(failed)).not.toBeInTheDocument();
  });

  it('are said to be none when there are none', async () => {
    show(table);
    expect(await screen.findByText(empty)).toBeInTheDocument();
    expect(screen.queryByText(failed)).not.toBeInTheDocument();
  });
});

describe('a trade', () => {
  it('shows the API account in both layouts when the legacy address field is absent', async () => {
    rows = [trade('2', { address: undefined, account: 'ak_account' })];
    show(<TokenTrades token={TOKEN} />);

    expect(await screen.findAllByText('ak_account')).toHaveLength(2);
  });

  it('shows who sold how much, at which price, and opens in the explorer', async () => {
    rows = [trade('1')];
    show(<TokenTrades token={TOKEN} />);

    expect((await screen.findAllByText('ak_1')).length).toBeGreaterThan(0);
    expect(screen.getByText('SELL')).toBeInTheDocument();
    expect(shows('5.00M')).toBe(true);
    expect(shows('0.005859AE')).toBe(true);
    expect(shows('29,294.21AE')).toBe(true);
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(screen.getByTitle('Click to view in explorer'));
    expect(String(opened.mock.lastCall![0])).toContain('th_1');
  });

  it('that created the token is the one the token was created in', async () => {
    rows = [trade('1'), trade('wrong', { tx_type: 'create_community' })];
    show(<TokenTrades token={TOKEN} />);

    expect((await screen.findAllByText('ak_creator')).length).toBeGreaterThan(0);
    expect(screen.queryByText('ak_wrong')).not.toBeInTheDocument();
  });

  it('shows up on a new token without a reload', async () => {
    show(<TokenTrades token={TOKEN} />);
    await screen.findByText(/trades will appear/i);

    rows = [trade('first')];
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await waitFor(() => expect(screen.getAllByText('ak_first').length).toBeGreaterThan(0));
  });
});

describe('a holder', () => {
  it.each([
    ['5e+25', '25%'],
    ['50000000000000000000000000', '25%'],
    ['1e+18', '<0.01%'],
    ['0', '0%'],
    ['NaN', '0%'],
  ])('with a balance of %s has %s of the supply', async (balance, share) => {
    rows = [holder('1', balance)];
    show(<TokenHolders token={TOKEN} />);

    await screen.findByText('ak_1');
    expect(shows(share)).toBe(true);
  });
});
