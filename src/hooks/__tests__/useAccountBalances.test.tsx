import { Contract } from '@aeternity/aepp-sdk';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createStore } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import { middlewareResponse } from '@/__tests__/helpers/fakeMiddleware';
import { sdkWrapper } from '@/__tests__/helpers/sdkWrapper';
import { balanceAtom } from '@/atoms/walletAtoms';
import { CONFIG } from '@/config';
import { useAccountBalances } from '../useAccountBalances';

type TokenRow = { contract_id: string; amount: bigint | number | null; decimals: number };
/** A token as the middleware lists it, and as the hook gives it back. */
const row = (contract: string, amount: TokenRow['amount']): TokenRow => (
  { contract_id: contract, amount, decimals: 18 }
);
const listed = (contract: string, amount: string) => (
  { contract_id: contract, amount, decimals: 18 }
);

// The hook caches loads per account for the whole module, so each test uses its own accounts.
let accounts = 0;
const freshAccount = () => {
  accounts += 1;
  return `ak_balances${accounts}`;
};

/**
 * AE on the node, AEX-9 rows on the middleware (in pages) and WAE in its contract.
 * `failingPage` is the index of the page the middleware answers 503 for, per account.
 */
function fakeChain({
  ae = {} as Record<string, string>,
  tokenPages = {} as Record<string, TokenRow[][]>,
  wae = {} as Record<string, bigint>,
  failingPage = {} as Record<string, number>,
} = {}) {
  const sdk = {
    getContext: () => ({}),
    getBalance: vi.fn(async (account: string) => ae[account] ?? '0'),
  };
  const waeReads = vi.fn();
  vi.spyOn(Contract, 'initialize').mockImplementation(async ({ address }: any) => {
    if (address !== CONFIG.DEX_WAE) throw new Error(`unexpected contract ${address}`);
    return {
      balance: async (owner: string) => {
        waeReads(owner);
        return { decodedResult: wae[owner] };
      },
    } as any;
  });
  const middleware = vi.fn(async (input: string) => {
    const url = new URL(input);
    const account = url.pathname.split('/').pop()!;
    const pages = tokenPages[account] ?? [[]];
    const page = Number(url.searchParams.get('page') ?? 0);
    if (failingPage[account] === page) return middlewareResponse({ error: 'timeout' }, input, 503);
    url.searchParams.set('page', String(page + 1));
    const base = new URL(CONFIG.MIDDLEWARE_URL).pathname.replace(/\/$/, '');
    const next = page + 1 < pages.length ? `${url.pathname.slice(base.length)}${url.search}` : null;
    return middlewareResponse({ data: pages[page], next }, input);
  });
  vi.stubGlobal('fetch', middleware);
  return {
    sdk, ae, tokenPages, wae, failingPage, waeReads, middleware,
  };
}

function renderBalances(
  account: string,
  chain: ReturnType<typeof fakeChain>,
  { store = createStore(), enabled = true } = {},
) {
  return renderHook(
    (props: { account: string; enabled: boolean }) => useAccountBalances(props.account, props),
    { wrapper: sdkWrapper(chain.sdk, { store }), initialProps: { account, enabled } },
  );
}

const wae = (amount: string) => ({
  ...listed(CONFIG.DEX_WAE, amount), token_name: 'Wrapped AE', token_symbol: 'WAE',
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the AE balance', () => {
  it('keeps every aetto of the balance and gives it in AE', async () => {
    const account = freshAccount();
    const chain = fakeChain({ ae: { [account]: '2500000000000000001' } });
    const { result } = renderBalances(account, chain);

    await waitFor(() => expect(result.current.balanceAettos).toBe('2500000000000000001'));
    expect(result.current.decimalBalance.toString(2)).toBe('2.50');
  });

  it('waits for a fresh read rather than trust a balance an old session stored rounded', async () => {
    const account = freshAccount();
    const chain = fakeChain({ ae: { [account]: '1500000000000000007' } });
    const store = createStore();
    store.set(balanceAtom, { [account]: 1500000000000000000 });
    const { result } = renderBalances(account, chain, { store });

    expect(result.current.balanceAettos).toBeUndefined();
    await waitFor(() => expect(result.current.balanceAettos).toBe('1500000000000000007'));
  });

  it('keeps each account apart when the user switches', async () => {
    const [first, second] = [freshAccount(), freshAccount()];
    const chain = fakeChain({ ae: { [first]: '1000000000000000000', [second]: '7' } });
    const { result, rerender } = renderBalances(first, chain);
    await waitFor(() => expect(result.current.balanceAettos).toBe('1000000000000000000'));

    rerender({ account: second, enabled: true });
    await waitFor(() => expect(result.current.balanceAettos).toBe('7'));
    expect(result.current.selectedAccount).toBe(second);
  });
});

describe('token balances', () => {
  it('lists every token the middleware returns, across pages', async () => {
    const account = freshAccount();
    const chain = fakeChain({
      tokenPages: {
        [account]: [
          [row('ct_one', 1n)],
          [row('ct_two', 2n), row(CONFIG.DEX_WAE, 3n)],
        ],
      },
    });
    const { result } = renderBalances(account, chain);

    await waitFor(() => expect(result.current.aex9Balances).toEqual([
      listed('ct_one', '1'),
      listed('ct_two', '2'),
      listed(CONFIG.DEX_WAE, '3'),
    ]));
    expect(chain.waeReads).not.toHaveBeenCalled();
  });

  it('reads WAE from its contract when the middleware does not list it', async () => {
    const account = freshAccount();
    const chain = fakeChain({
      tokenPages: { [account]: [[row('ct_one', 1n)]] },
      wae: { [account]: 5n },
    });
    const { result } = renderBalances(account, chain);

    await waitFor(() => expect(result.current.aex9Balances).toEqual([
      listed('ct_one', '1'),
      wae('5'),
    ]));
  });

  it('keeps every base unit of a token balance past 2^53', async () => {
    const account = freshAccount();
    const chain = fakeChain({
      tokenPages: { [account]: [[row('ct_lp', 6170855094038597954340n)]] },
    });
    const { result } = renderBalances(account, chain);

    await waitFor(() => expect(result.current.aex9Balances).toEqual([
      listed('ct_lp', '6170855094038597954340'),
      wae('0'),
    ]));
  });

  it('reads a missing amount as zero and skips one that is not an integer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const account = freshAccount();
    const chain = fakeChain({
      tokenPages: { [account]: [[row('ct_none', null), row('ct_one', 1n), row(CONFIG.DEX_WAE, 2.5)]] },
      wae: { [account]: 4n },
    });
    const { result } = renderBalances(account, chain);

    await waitFor(() => expect(result.current.aex9Balances).toEqual([
      listed('ct_none', '0'),
      listed('ct_one', '1'),
      wae('4'),
    ]));
    expect(warn).toHaveBeenCalledOnce();
  });

  it('keeps the last full list, with WAE read from the chain, when a later page fails', async () => {
    const account = freshAccount();
    const chain = fakeChain({
      tokenPages: { [account]: [[row('ct_one', 1n)], [row('ct_two', 2n), row(CONFIG.DEX_WAE, 3n)]] },
    });
    const { result } = renderBalances(account, chain);
    await waitFor(() => expect(result.current.aex9Balances).toHaveLength(3));

    chain.tokenPages[account] = [[row('ct_one', 10n)], [row('ct_two', 20n), row(CONFIG.DEX_WAE, 30n)]];
    chain.failingPage[account] = 1;
    chain.wae[account] = 7n;
    await act(() => result.current.loadAccountData({ force: true }));
    expect(result.current.aex9Balances).toEqual([listed('ct_one', '1'), listed('ct_two', '2'), wae('7')]);

    // Nothing is fresh, so the next load reads the middleware again.
    delete chain.failingPage[account];
    await act(() => result.current.loadAccountData());
    expect(result.current.aex9Balances).toEqual([
      listed('ct_one', '10'), listed('ct_two', '20'), listed(CONFIG.DEX_WAE, '30'),
    ]);
  });

  it('reports the gap, and still reads WAE from the chain, when the first page fails', async () => {
    const account = freshAccount();
    const chain = fakeChain({
      tokenPages: { [account]: [[row('ct_one', 1n)]] },
      wae: { [account]: 5n },
      failingPage: { [account]: 0 },
    });
    const { result } = renderBalances(account, chain);
    await waitFor(() => expect(result.current.aex9Balances).toEqual([wae('5')]));

    await expect(act(() => result.current.loadAccountAex9Balances())).rejects.toThrow('503');
    expect(result.current.aex9Balances).toEqual([wae('5')]);
  });

  it('lists a WAE balance of zero when the account holds none', async () => {
    const account = freshAccount();
    const chain = fakeChain();
    const { result } = renderBalances(account, chain);
    await waitFor(() => expect(result.current.aex9Balances).toEqual([wae('0')]));
  });
});

describe('when balances are loaded', () => {
  it('loads nothing while disabled or without an account', async () => {
    const chain = fakeChain();
    renderBalances(freshAccount(), chain, { enabled: false });
    renderBalances('', chain);
    await act(async () => {});
    expect(chain.sdk.getBalance).not.toHaveBeenCalled();
    expect(chain.middleware).not.toHaveBeenCalled();
  });

  it('loads once for components that ask at the same moment', async () => {
    const account = freshAccount();
    const chain = fakeChain({ ae: { [account]: '9' } });
    const store = createStore();
    const views = [1, 2].map(() => renderBalances(account, chain, { store }));

    await waitFor(() => views.forEach(({ result }) => {
      expect(result.current.balanceAettos).toBe('9');
    }));
    expect(chain.sdk.getBalance).toHaveBeenCalledTimes(1);
    expect(chain.middleware).toHaveBeenCalledTimes(1);
  });

  it('serves balances from the last 30 seconds and reads again after that', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const account = freshAccount();
    const chain = fakeChain({ ae: { [account]: '1' } });
    const { result } = renderBalances(account, chain);
    await waitFor(() => expect(result.current.aex9Balances).toEqual([wae('0')]));

    chain.ae[account] = '2';
    vi.setSystemTime(Date.now() + 29_000);
    await act(() => result.current.loadAccountData());
    expect(result.current.balanceAettos).toBe('1');
    expect(chain.sdk.getBalance).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 2_000);
    await act(() => result.current.loadAccountData());
    await waitFor(() => expect(result.current.balanceAettos).toBe('2'));
  });

  it('reads again at once when forced, as after the user sends a transaction', async () => {
    const account = freshAccount();
    const chain = fakeChain({ ae: { [account]: '100' }, wae: { [account]: 1n } });
    const { result } = renderBalances(account, chain);
    await waitFor(() => expect(result.current.aex9Balances).toEqual([wae('1')]));

    chain.ae[account] = '40';
    chain.wae[account] = 61n;
    await act(() => result.current.loadAccountData({ force: true }));

    await waitFor(() => expect(result.current.balanceAettos).toBe('40'));
    await waitFor(() => expect(result.current.aex9Balances).toEqual([wae('61')]));
  });
});
