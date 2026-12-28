import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import BigNumber from 'bignumber.js';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { DexTokenDto } from '../../../../api/generated';
import { CONFIG } from '../../../../config';
import SwapForm from '../SwapForm';

const WAE = CONFIG.DEX_WAE;
const ae = {
  address: 'AE', symbol: 'AE', decimals: 18, is_ae: true,
} as unknown as DexTokenDto;
const wae = { address: WAE, symbol: 'WAE', decimals: 18 } as DexTokenDto;
const out = { address: 'ct_out', symbol: 'OUT', decimals: 18 } as DexTokenDto;
const mid = { address: 'ct_mid', symbol: 'MID', decimals: 18 } as DexTokenDto;
const SLIPPAGE_PCT = 1;

type Pool = {
  address: string; token0: string; token1: string; reserve0: bigint; reserve1: bigint;
};

/**
 * One DEX seen from both sides: the backend lists routes over these pools, and the router
 * quotes from the same reserves the way the pair contracts do, with their 0.3% fee.
 * Each route lists the addresses of its pools.
 */
const dex = vi.hoisted(() => ({
  pools: new Map<string, Pool>(),
  routes: [] as string[][],
  routerCalls: 0,
  offline: false,
}));

function pool(address: string, tokenA: string, tokenB: string, reserveA: number, reserveB: number) {
  dex.pools.set(address, {
    address,
    token0: tokenA,
    token1: tokenB,
    reserve0: BigInt(new BigNumber(reserveA).shiftedBy(18).toFixed(0)),
    reserve1: BigInt(new BigNumber(reserveB).shiftedBy(18).toFixed(0)),
  });
}

function reservesFor(from: string, to: string) {
  const found = [...dex.pools.values()].find(({ token0, token1 }) => (
    (token0 === from && token1 === to) || (token0 === to && token1 === from)
  ));
  if (!found) throw new Error(`No pair ${from}/${to}`);
  const { reserve0, reserve1 } = found;
  return found.token0 === from ? [reserve0, reserve1] : [reserve1, reserve0];
}

function routerAmountsOut(amountIn: bigint, path: string[]) {
  const amounts = [amountIn];
  path.slice(1).forEach((to, index) => {
    const [reserveIn, reserveOut] = reservesFor(path[index], to);
    if (!reserveIn || !reserveOut) throw new Error('INSUFFICIENT_LIQUIDITY');
    const withFee = amounts[index] * 997n;
    amounts.push((withFee * reserveOut) / (reserveIn * 1000n + withFee));
  });
  return amounts;
}

const routerQuote = (amountIn: number, path: string[]) => {
  const amounts = routerAmountsOut(BigInt(new BigNumber(amountIn).shiftedBy(18).toFixed(0)), path);
  return new BigNumber(amounts[amounts.length - 1].toString()).shiftedBy(-18).toString();
};

// The quote callbacks depend on the SDK instance, so it must stay the same across renders.
const { executeSwap, sdk } = vi.hoisted(() => ({ executeSwap: vi.fn(), sdk: {} }));

vi.mock('../../../../hooks', () => ({
  useAccount: () => ({ activeAccount: 'ak_trader' }),
  useAeSdk: () => ({ sdk }),
  useDex: () => ({ slippagePct: SLIPPAGE_PCT, deadlineMins: 30 }),
}));
vi.mock('../../hooks/useTokenList', () => ({
  useTokenList: () => ({ tokens: [ae, wae, out, mid], loading: false }),
}));
vi.mock('../../hooks/useTokenBalances', () => ({
  useTokenBalances: () => ({ balances: { in: '5000', out: '0' } }),
}));
vi.mock('../../hooks/useSwapExecution', () => ({
  useSwapExecution: () => ({ loading: false, swapStep: null, executeSwap }),
}));
vi.mock('../../../../libs/dex', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../../libs/dex')>(),
  initDexContracts: async () => ({
    factory: {},
    router: {
      get_amounts_out: async (amountIn: bigint, path: string[]) => {
        dex.routerCalls += 1;
        if (dex.offline) throw new Error('Router unavailable');
        return { decodedResult: routerAmountsOut(amountIn, path) };
      },
    },
  }),
}));
vi.mock('../../../../api/generated', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  DexPairService: { getPairByFromTokenAndToToken: () => Promise.resolve(null) },
}));
vi.mock('../TokenSelector', () => ({ default: () => <button type="button">Choose token</button> }));

/** The superhero-api `/dex/swap-routes` endpoint, answering from `dex.routes`. */
function serveSwapRoutes() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!String(url).includes('/api/dex/swap-routes/')) return new Response(null, { status: 404 });
    const body = dex.routes.map((route) => route.map((address) => {
      const {
        token0, token1, reserve0, reserve1,
      } = dex.pools.get(address)!;
      return {
        address,
        token0,
        token1,
        synchronized: reserve0 > 0n && reserve1 > 0n,
        liquidityInfo: { reserve0: reserve0.toString(), reserve1: reserve1.toString() },
      };
    }));
    return new Response(JSON.stringify(body), { status: 200 });
  }));
}

function renderSwap(to: DexTokenDto) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/defi/swap?from=AE&to=${to.address}`]}>
        <SwapForm />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function pay(amount: string) {
  fireEvent.change(await screen.findByLabelText(/You pay/), { target: { value: amount } });
}

async function confirmSwap() {
  fireEvent.click(await screen.findByRole('button', { name: /Review (swap|conversion)/ }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm in Wallet' }));
  return dialog;
}

beforeEach(() => {
  dex.pools.clear();
  dex.routes = [];
  dex.routerCalls = 0;
  dex.offline = false;
  executeSwap.mockReset();
  executeSwap.mockResolvedValue('th_swap');
  serveSwapRoutes();
});

describe('a swap quoted from the backend’s routes', () => {
  it('shows what the router pays rather than the spot price, and swaps for exactly that', async () => {
    pool('ct_pair', WAE, out.address, 1000, 2000);
    dex.routes = [['ct_pair']];
    const quoted = routerQuote(10, [WAE, out.address]);
    expect(Number(quoted)).toBeLessThan(20); // The spot price would promise 20.

    renderSwap(out);
    await pay('10');

    await waitFor(() => expect(screen.getByLabelText(/You receive/)).toHaveAttribute('title', quoted));
    const dialog = await confirmSwap();
    // 10 into 1,000 moves the price by just under 1%, measured on the backend's reserves.
    expect(within(dialog).getByText('0.99%')).toBeInTheDocument();
    expect(executeSwap).toHaveBeenCalledWith(expect.objectContaining({
      amountIn: '10',
      amountOut: quoted,
      path: [WAE, out.address],
      isExactIn: true,
      slippagePct: SLIPPAGE_PCT,
    }));
  });

  it('never offers a spot-price estimate as a quote when the router fails', async () => {
    pool('ct_pair', WAE, out.address, 1000, 2000);
    dex.routes = [['ct_pair']];
    dex.offline = true;
    renderSwap(out);
    await pay('10');
    expect(await screen.findByRole('button', { name: 'Quote unavailable' })).toBeDisabled();
    expect(screen.getByLabelText(/You receive/)).toHaveValue('');
    expect(executeSwap).not.toHaveBeenCalled();
  });

  it('routes around an empty pool', async () => {
    pool('ct_empty', WAE, out.address, 0, 0);
    pool('ct_wae_mid', WAE, mid.address, 1000, 1000);
    pool('ct_mid_out', mid.address, out.address, 1000, 1000);
    dex.routes = [['ct_empty'], ['ct_wae_mid', 'ct_mid_out']];
    const path = [WAE, mid.address, out.address];

    renderSwap(out);
    await pay('10');

    await waitFor(() => expect(screen.getByLabelText(/You receive/)).toHaveAttribute('title', routerQuote(10, path)));
    expect(screen.getByText('2 pools × 0.3%')).toBeInTheDocument();
    expect(screen.getByText('0.03 AE')).toBeInTheDocument();
    const nextIn = routerQuote(10, [WAE, mid.address]);
    const midFee = new BigNumber(nextIn).times('0.003').toFormat();
    expect(screen.getByText(`${midFee} MID`)).toBeInTheDocument();
    const dialog = await confirmSwap();
    expect(within(dialog).getByText('0.03 AE')).toBeInTheDocument();
    expect(executeSwap).toHaveBeenCalledWith(expect.objectContaining({ path }));
  });

  it('offers no route when the only pool is empty', async () => {
    pool('ct_empty', WAE, out.address, 0, 0);
    dex.routes = [['ct_empty']];

    renderSwap(out);
    await pay('10');

    const button = await screen.findByRole('button', { name: /No route/i });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(executeSwap).not.toHaveBeenCalled();
  });

  it('refuses more than the pool holds and says how much it can take', async () => {
    pool('ct_pair', WAE, out.address, 1000, 2000);
    dex.routes = [['ct_pair']];

    renderSwap(out);
    await pay('1500');

    expect(await screen.findByText(/Reduce your input amount to 1,000 AE or less/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /No route/i })).toBeDisabled();
    expect(executeSwap).not.toHaveBeenCalled();
  });
});

describe('wrapping AE', () => {
  it('quotes one WAE for each AE without asking the router, and wraps that amount', async () => {
    renderSwap(wae);
    await pay('3.5');

    await waitFor(() => expect(screen.getByLabelText(/You receive/)).toHaveAttribute('title', '3.5'));
    expect(screen.queryByText(/slippage/i)).toBeNull();
    expect(screen.getByText(/None · exact 1:1/)).toBeInTheDocument();
    const dialog = await confirmSwap();
    expect(within(dialog).queryByText(/slippage|price impact|deadline/i)).toBeNull();
    expect(executeSwap).toHaveBeenCalledWith(expect.objectContaining({
      amountIn: '3.5', amountOut: '3.5', tokenIn: ae, tokenOut: wae,
    }));
    expect(dex.routerCalls).toBe(0);
  });
});
