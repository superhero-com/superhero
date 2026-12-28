import { fromAettos, subSlippage, toAettos } from '@/libs/dex';
import { exactAmount } from '@/components/dex/core/swapAmounts';

// Mirror the router arguments, including the one-base-unit floor, without rounding for display.
export const depositMinimum = (value: string, decimals: number, tolerance: number) => {
  const raw = subSlippage(toAettos(value, decimals), tolerance);
  return exactAmount(fromAettos(raw < 1n ? 1n : raw, decimals));
};
