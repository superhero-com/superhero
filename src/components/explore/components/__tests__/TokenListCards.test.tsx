import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  describe, expect, it, vi,
} from 'vitest';
import type { DexTokenDto } from '@/api/generated';
import { TokenListCards } from '../TokenListCards';

vi.mock('@/hooks/useCurrencies', async () => {
  const { Decimal } = await import('@/libs/decimal');
  return {
    useCurrencies: () => ({
      currentCurrencyCode: 'usd',
      currentCurrencyInfo: { symbol: '$' },
      getFiat: () => Decimal.ZERO,
    }),
  };
});

const price = {
  ae: 1, usd: 0, eur: 0, aud: 0, brl: 0, cad: 0, chf: 0, gbp: 0, xau: 0,
};
const tokenWithChange = (symbol: string, percentage: string): DexTokenDto => {
  const period = { percentage, volume: price };
  return {
    address: `ct_${symbol}`,
    symbol,
    name: symbol,
    pairs_count: 1,
    decimals: 18,
    created_at: '2026-01-01T00:00:00Z',
    is_ae: false,
    listed: true,
    price,
    summary: {
      address: `ct_${symbol}`,
      total_volume: price,
      change: { '24h': period, '7d': period, '30d': period },
    },
  };
};

function showCards(tokens: DexTokenDto[]) {
  render(
    <MemoryRouter>
      <TokenListCards
        tokens={tokens}
        sort={{ key: '24hchange', asc: false }}
        onSortChange={vi.fn()}
        search=""
        onSearchChange={vi.fn()}
        loading={false}
        hideControls
        timeframe="24h"
      />
    </MemoryRouter>,
  );
}

describe('DeFi token cards', () => {
  it('shows a rise with a plus sign and a fall with a minus sign', () => {
    showCards([tokenWithChange('UP', '3.1'), tokenWithChange('DOWN', '-5.25')]);
    expect(screen.getByText('+3.10%')).toHaveClass('text-green-400');
    expect(screen.getByText('-5.25%')).toHaveClass('text-red-400');
  });
});
