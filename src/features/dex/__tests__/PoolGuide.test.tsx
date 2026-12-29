import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import {
  describe, expect, it, vi,
} from 'vitest';
import type { DexTokenDto } from '@/api/generated';
import { PoolGuide } from '../PoolGuide';
import LiquidityConfirmation from '../components/LiquidityConfirmation';
import { depositMinimum } from '../utils/depositMinimum';

describe('Pool walkthrough', () => {
  it('keeps the selected withdrawal fraction as the sample pool rebalances', () => {
    render(<PoolGuide />);
    expect(screen.getByRole('status')).toHaveTextContent('5 AE + 10 XYZ');
    fireEvent.click(screen.getByRole('button', { name: 'After a price move' }));
    expect(screen.getByRole('status')).toHaveTextContent('2.5 AE + 20 XYZ');
    expect(screen.getByText(/2\.5 AE gap/)).toBeVisible();
    const slider = screen.getByRole('slider');
    fireEvent.change(slider, { target: { value: '100' } });
    expect(screen.getByRole('status')).toHaveTextContent('5 AE + 40 XYZ');
    fireEvent.click(screen.getByRole('button', { name: 'At deposit' }));
    expect(screen.getByRole('status')).toHaveTextContent('10 AE + 20 XYZ');
    fireEvent.change(slider, { target: { value: '0' } });
    expect(screen.getByRole('status')).toHaveTextContent('0 AE + 0 XYZ');
  });

  it('explains variable earnings and loss of principal without requiring a wallet', () => {
    render(<PoolGuide />);
    expect(screen.getByText(/0\.003 AE before any protocol share/)).toBeVisible();
    fireEvent.click(screen.getByText('What could I lose?'));
    expect(screen.getByText(/entire deposit/)).toBeVisible();
  });

  it('matches the router by rounding the allowed reduction down to whole units', () => {
    expect(depositMinimum('1', 0, 5)).toBe('1');
    expect(depositMinimum('1.000001', 6, 1)).toBe('0.990001');
    expect(depositMinimum('0.000000000000000001', 18, 5)).toBe('0.000000000000000001');
  });

  it('reviews both contracts and both minimums before invoking the wallet', () => {
    const submit = vi.fn();
    render(
      <LiquidityConfirmation
        show
        first
        loading={false}
        onClose={vi.fn()}
        onConfirm={submit}
        amountA="10"
        amountB="1"
        slippagePct={5}
        deadlineMins={15}
        pairPreview={null}
        tokenA={{ address: 'AE', symbol: 'AE', decimals: 18 } as DexTokenDto}
        tokenB={{ address: 'ct_token', symbol: 'XYZ', decimals: 0 } as DexTokenDto}
      />,
    );
    const review = within(screen.getByRole('dialog', { name: 'Review deposit' }));
    expect(review.getByText('ct_token')).toBeVisible();
    expect(review.getByText('9.5 AE')).toBeVisible();
    expect(review.getAllByText('1 XYZ')).toHaveLength(2);
    expect(review.getByText(/sets the opening price/)).toBeVisible();
    expect(review.getByText(/Keep AE for network fees/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(review.getByRole('button', { name: /confirm in wallet/i }));
    expect(submit).toHaveBeenCalledOnce();
  });
});
