import { act, renderHook } from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { DexTokenDto } from '../../../../api/generated';
import { CONFIG } from '../../../../config';
import { useSwapQuote } from '../useSwapQuote';

/** Pools on chain, keyed `tokenA|tokenB` in both directions, with reserves in that order. */
const { pools, routerQuote } = vi.hoisted(() => ({
  pools: new Map<string, [bigint, bigint]>(),
  routerQuote: vi.fn(),
}));
vi.mock('../../../../hooks', () => ({ useAeSdk: () => ({ sdk: {} }) }));
vi.mock('../../../../libs/dexBackend', () => ({
  getSwapRoutes: async () => { throw new Error('dex-backend unreachable'); },
}));
vi.mock('../../../../libs/dex', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../../libs/dex')>(),
  initDexContracts: async () => ({ factory: {}, router: { get_amounts_out: routerQuote } }),
  fetchPairReserves: async (_sdk: unknown, _factory: unknown, tokenA: string, tokenB: string) => {
    const reserves = pools.get(`${tokenA}|${tokenB}`);
    return reserves ? { reserveA: reserves[0], reserveB: reserves[1], token0: tokenA } : null;
  },
}));

const tokenIn = { address: 'ct_input', decimals: 0, symbol: 'IN' } as DexTokenDto;
const tokenOut = { address: 'ct_output', decimals: 0, symbol: 'OUT' } as DexTokenDto;

function pool(tokenA: string, tokenB: string, reserveA: bigint, reserveB: bigint) {
  pools.set(`${tokenA}|${tokenB}`, [reserveA, reserveB]);
  pools.set(`${tokenB}|${tokenA}`, [reserveB, reserveA]);
}

async function quoteSelling(amountIn: string) {
  const { result } = renderHook(() => useSwapQuote());
  let quote!: Awaited<ReturnType<typeof result.current.refreshQuote>>;
  await act(async () => {
    quote = await result.current.refreshQuote({
      amountIn, amountOut: '', tokenIn, tokenOut, isExactIn: true,
    });
  });
  return { quote, routeInfo: result.current.routeInfo };
}

beforeEach(() => {
  pools.clear();
});

describe('a swap routed on chain while the backend is down', () => {
  it('has the price impact of a direct pair', async () => {
    // Selling 250 into 1,000 gets 200 back: 1.25 a token, against 1 before the trade.
    pool(tokenIn.address, tokenOut.address, 1000n, 1000n);
    routerQuote.mockResolvedValue({ decodedResult: [250n, 200n] });

    const { quote, routeInfo } = await quoteSelling('250');

    expect(quote).toMatchObject({ path: [tokenIn.address, tokenOut.address], amountOut: '200' });
    expect(quote.priceImpact).toBe(-20);
    expect(routeInfo.priceImpact).toBe(-20);
  });

  it('has the price impact of both hops through WAE', async () => {
    // 250 buys 200 WAE, which buy 1000 - 1000 * 1000 / 1200 = 166.67 OUT: 1.5 a token.
    pool(tokenIn.address, CONFIG.DEX_WAE, 1000n, 1000n);
    pool(CONFIG.DEX_WAE, tokenOut.address, 1000n, 1000n);
    routerQuote.mockResolvedValue({ decodedResult: [250n, 200n, 166n] });

    const { quote, routeInfo } = await quoteSelling('250');

    expect(quote.path).toEqual([tokenIn.address, CONFIG.DEX_WAE, tokenOut.address]);
    expect(quote.priceImpact).toBeCloseTo(-100 / 3, 9);
    expect(routeInfo.priceImpact).toBeCloseTo(-100 / 3, 9);
  });
});
