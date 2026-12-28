import { render, screen } from '@testing-library/react';
import {
  describe, expect, it, vi,
} from 'vitest';

import type { DexTokenDto } from '@/api/generated';
import { getPriceImpactForRoute, getReceivedTokensForPairReserves } from '@/libs/swapUtils';
import SwapConfirmation from '../SwapConfirmation';

const tokenIn = { address: 'ct_in', decimals: 18, symbol: 'IN' } as DexTokenDto;
const tokenOut = { address: 'ct_out', decimals: 18, symbol: 'OUT' } as DexTokenDto;
/** One pair holding 1,000 of each token. */
const route = [{
  token0: tokenIn.address,
  token1: tokenOut.address,
  liquidityInfo: { reserve0: 1000, reserve1: 1000 },
}];
const WARNING = /High price impact/;
const confirmButton = () => screen.getByRole('button', { name: 'Confirm in Wallet' });

function confirmSwap(amountIn: number, priceImpactPct: number | null) {
  render(
    <SwapConfirmation
      show
      onClose={vi.fn()}
      onConfirm={vi.fn()}
      tokenIn={tokenIn}
      tokenOut={tokenOut}
      amountIn={String(amountIn)}
      amountOut={getReceivedTokensForPairReserves([[1000, 1000]], amountIn).toString()}
      isExactIn
      slippagePct={1}
      deadlineMins={20}
      priceImpactPct={priceImpactPct}
      routeInfo={{ path: [tokenIn.address, tokenOut.address] }}
      tokens={[tokenIn, tokenOut]}
    />,
  );
}

/** Confirms selling `amountIn` into the pair, with the impact the quote gives that trade. */
const confirmTrade = (amountIn: number) => confirmSwap(
  amountIn,
  getPriceImpactForRoute(route, tokenIn.address, amountIn),
);

describe('swap confirmation', () => {
  it('shows the per-unit rate for a fractional input and includes the pool fee', () => {
    confirmTrade(0.5);
    expect(screen.getByText(/1 IN ≈ 0.99950025 OUT/)).toBeInTheDocument();
    expect(screen.getByText(/1 OUT ≈ 1.0005 IN/)).toBeInTheDocument();
    expect(screen.getByText('0.0015 IN')).toBeInTheDocument();
  });

  it('shows a high price impact in red and warns about it before the user confirms', () => {
    // Selling 250 into 1,000 gets 200 back: 1.25 a token, against 1 before the trade.
    confirmTrade(250);
    expect(screen.getByText('200')).toBeInTheDocument();
    expect(screen.getByText('20.00%')).toHaveClass('text-red-400');
    expect(screen.getByText(WARNING)).toBeInTheDocument();
    expect(confirmButton()).toHaveAccessibleDescription(WARNING);
  });

  it.each([
    [70, '6.54%', 'text-[#ffb86b]'],
    [1, '0.10%', 'text-green-400'],
  ])('shows the impact of selling %i without a warning', (amountIn, shown, colour) => {
    confirmTrade(amountIn);
    expect(screen.getByText(shown)).toHaveClass(colour);
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    expect(confirmButton()).not.toHaveAccessibleDescription();
  });

  it.each([
    [-10.001, '10.00%', 'text-red-400', true],
    [-10, '10.00%', 'text-[#ffb86b]', false],
    [-5.001, '5.00%', 'text-[#ffb86b]', false],
    [-5, '5.00%', 'text-green-400', false],
    [-0.004, '<0.01%', 'text-green-400', false],
  ])('judges an impact of %s by its size, unrounded', (impact, shown, colour, warns) => {
    confirmSwap(100, impact);
    expect(screen.getByText(shown)).toHaveClass(colour);
    expect(screen.queryByText(WARNING) !== null).toBe(warns);
  });

  it('shows no impact and no warning when the quote has none', () => {
    confirmSwap(250, null);
    expect(screen.queryByText('Price Impact')).not.toBeInTheDocument();
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });
});
