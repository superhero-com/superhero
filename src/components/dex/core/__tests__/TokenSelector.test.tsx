import { encode, Encoding } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { createStore } from 'jotai';
import { useState } from 'react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import { middlewareResponse } from '@/__tests__/helpers/fakeMiddleware';
import { sdkWrapper } from '@/__tests__/helpers/sdkWrapper';
import { OpenAPI, type DexTokenDto } from '@/api/generated';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { CONFIG } from '@/config';
import { useTokenList } from '../../hooks/useTokenList';
import TokenSelector from '../TokenSelector';

const contract = (seed: number) => encode(new Uint8Array(32).fill(seed), Encoding.ContractAddress);
const ACCOUNT = encode(new Uint8Array(32).fill(1), Encoding.AccountAddress);

const token = (fields: Partial<DexTokenDto> & Pick<DexTokenDto, 'address' | 'symbol'>): DexTokenDto => ({
  name: fields.symbol,
  decimals: 18,
  pairs_count: 1,
  created_at: '2026-01-01T00:00:00.000Z',
  is_ae: false,
  listed: false,
  price: undefined as unknown as DexTokenDto['price'],
  summary: null,
  ...fields,
});
const traded = { total_volume: { ae: '1200' }, change: {} } as unknown as DexTokenDto['summary'];

const WAE = token({
  address: CONFIG.DEX_WAE, symbol: 'WAE', name: 'Wrapped AE', listed: true, summary: traded,
});
const USDT = token({
  address: contract(2), symbol: 'USDT', name: 'Tether USD', decimals: 6, listed: true, summary: traded,
});
const GEM = token({ address: contract(3), symbol: 'GEM', summary: traded });
const DUST = token({ address: contract(4), symbol: 'DUST' });
/** On chain only, unknown to the DEX: a token that copies USDT's symbol, and a fresh one. */
const FAKE_USDT = {
  contract_id: contract(5), symbol: 'USDT', name: 'Tether USD', decimals: 18,
};
const FRESH = {
  contract_id: contract(6), symbol: 'FRESH', name: 'Fresh Token', decimals: 8,
};
const chainTokens = [FAKE_USDT, FRESH];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

/** The DEX backend lists its tokens; the middleware knows every AEX-9 token on chain. */
async function serve(input: RequestInfo | URL) {
  const url = new URL(String(input));
  const { pathname, searchParams } = url;
  const dexTokens = [WAE, USDT, GEM, DUST];
  if (pathname === '/api/dex/tokens') {
    const term = searchParams.get('search')?.toLowerCase();
    const items = dexTokens.filter(({ symbol, name }) => !term
      || symbol.toLowerCase().includes(term) || name.toLowerCase().includes(term));
    return json({ items, meta: { totalPages: 1 } });
  }
  if (pathname.startsWith('/api/dex/tokens/')) {
    const found = dexTokens.find(({ address }) => pathname.endsWith(address));
    return found ? json(found) : json({ message: 'Not Found' }, 404);
  }
  if (pathname.endsWith('/v3/aex9')) {
    const prefix = searchParams.get('prefix')!;
    const data = chainTokens.filter(({ symbol }) => symbol.startsWith(prefix));
    return middlewareResponse({ data }, url.href);
  }
  if (pathname.includes('/v3/aex9/')) {
    const found = chainTokens.find(({ contract_id: id }) => pathname.endsWith(id));
    return found ? middlewareResponse(found, url.href) : json({ error: 'not found' }, 404);
  }
  if (pathname.includes(`/v2/aex9/account-balances/${ACCOUNT}`)) {
    return middlewareResponse({
      data: [{
        contract_id: USDT.address, amount: 2_500_000, decimals: 6, token_symbol: 'USDT', token_name: 'Tether USD',
      }],
      next: null,
    }, url.href);
  }
  if (pathname === '/api/accounts/chain-names') return json({});
  throw new Error(`Unexpected request ${url.href}`);
}

beforeEach(() => {
  OpenAPI.BASE = 'https://api.test';
  vi.stubGlobal('fetch', vi.fn(serve));
});

/** The pay side of the swap card: the DEX's token list, and what the user picks from it. */
const PayToken = ({ otherToken }: { otherToken?: DexTokenDto }) => {
  const { tokens, loading } = useTokenList();
  const [selected, setSelected] = useState<DexTokenDto | null>(null);
  const [search, setSearch] = useState('');
  return (
    <>
      <TokenSelector
        variant="swap"
        labelForTrigger="You pay"
        selected={selected}
        skipToken={otherToken}
        onSelect={setSelected}
        tokens={tokens}
        loading={loading}
        searchValue={search}
        onSearchChange={setSearch}
      />
      <output aria-label="Chosen token">{selected && `${selected.symbol} ${selected.address} ${selected.decimals}`}</output>
    </>
  );
};

/** A fresh visit: new app state over the same browser storage. */
function visit(otherToken?: DexTokenDto) {
  const store = createStore();
  store.set(activeAccountAtom, ACCOUNT);
  const App = sdkWrapper({ getBalance: async () => (125n * 10n ** 17n).toString() }, { store });
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}>
      <App><PayToken otherToken={otherToken} /></App>
    </QueryClientProvider>,
  );
}

async function openPicker() {
  const trigger = screen.getByRole('button', { name: /^You pay:/ });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  return screen.findByRole('dialog', { name: 'Select a token' });
}

const search = (picker: HTMLElement, text: string) => fireEvent.change(
  within(picker).getByPlaceholderText('Search by token or paste address'),
  { target: { value: text } },
);
const short = (address: string) => `${address.slice(0, 6)}...${address.slice(-6)}`;
/** The row offering the token at `address`, found by the address it shows. */
const rowOf = (picker: HTMLElement, address: string) => within(picker).getByText(short(address)).closest('button')!;
/** The tokens offered, in order, by the address each row shows ("AE" for AE itself). */
const offered = (picker: HTMLElement) => {
  const rows = new Map<Element, string>();
  within(picker).queryAllByText(/^(ct_\w+\.\.\.\w+|AE)$/)
    .forEach((cell) => rows.set(cell.closest('button')!, cell.textContent!));
  return [...rows.values()];
};

describe('picking a token to swap', () => {
  it('marks only listed tokens as verified when a token on chain copies their symbol', async () => {
    visit();
    const picker = await openPicker();

    search(picker, 'USDT');

    const fake = await within(picker).findByText(short(FAKE_USDT.contract_id));
    expect(within(fake.closest('button')!).queryByLabelText('Verified token')).not.toBeInTheDocument();
    expect(within(rowOf(picker, USDT.address)).getByLabelText('Verified token')).toBeInTheDocument();
  });

  it('remembers a token picked from the chain-wide search, unverified', async () => {
    visit();
    let picker = await openPicker();
    search(picker, 'USDT');
    fireEvent.click(await within(picker).findByText(short(FAKE_USDT.contract_id)));

    expect(screen.getByLabelText('Chosen token')).toHaveTextContent(`USDT ${FAKE_USDT.contract_id} 18`);

    picker = await openPicker();
    const remembered = rowOf(picker, FAKE_USDT.contract_id);
    expect(within(remembered).queryByLabelText('Verified token')).not.toBeInTheDocument();
  });

  it('adds a token pasted by its address, with its own decimals, and offers it on the next visit', async () => {
    const firstVisit = visit();
    let picker = await openPicker();

    search(picker, FRESH.contract_id);
    expect(await within(picker).findByText('FRESH · Fresh Token')).toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('button', { name: 'Add Token' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'You pay: FRESH' })).toBeInTheDocument();
    expect(screen.getByLabelText('Chosen token')).toHaveTextContent(`FRESH ${FRESH.contract_id} 8`);

    firstVisit.unmount();
    visit();
    picker = await openPicker();
    expect(await within(picker).findByText(short(FRESH.contract_id))).toBeInTheDocument();
  });

  it('refuses to add an address that holds no token', async () => {
    visit();
    const picker = await openPicker();

    search(picker, contract(9));

    expect(await within(picker).findByRole('alert')).toHaveTextContent('No AEX-9 token found at this address.');
    expect(within(picker).getByRole('button', { name: 'Add Token' })).toBeDisabled();
  });

  it('hides tokens nobody trades until the user asks for all of them', async () => {
    visit();
    const picker = await openPicker();
    const active = ['AE', short(WAE.address), short(USDT.address), short(GEM.address)];
    await waitFor(() => expect(offered(picker)).toEqual(active));

    fireEvent.click(within(picker).getByRole('button', { name: 'Show all' }));

    expect(offered(picker)).toEqual([...active, short(DUST.address)]);
    expect(within(picker).getByRole('button', { name: 'Active only' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('excludes the opposite token but allows direct AE to WAE conversion', async () => {
    const againstAe = visit(token({ address: 'AE', symbol: 'AE', is_ae: true }));
    let picker = await openPicker();
    await waitFor(() => expect(offered(picker)).toEqual([
      short(WAE.address), short(USDT.address), short(GEM.address),
    ]));
    againstAe.unmount();

    visit(USDT);
    picker = await openPicker();
    await waitFor(() => expect(offered(picker)).toEqual(['AE', short(WAE.address), short(GEM.address)]));
  });

  it('shows each balance in the token\'s own units', async () => {
    visit();
    const picker = await openPicker();

    await waitFor(() => expect(within(rowOf(picker, USDT.address)).getByText('2.5')).toBeInTheDocument());
    const ae = within(picker).getByText('Native coin').closest('button')!;
    await waitFor(() => expect(within(ae).getByText('12.5')).toBeInTheDocument());
    expect(within(rowOf(picker, GEM.address)).getByText('0')).toBeInTheDocument();
  });
});
