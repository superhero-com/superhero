import BigNumber from 'bignumber.js';
import { CONFIG } from '@/config';

// Show every base unit for the amount the contract will enforce.
export const exactAmount = (value: string, places = 0) => {
  const amount = new BigNumber(value);
  return amount.toFormat(Math.max(places, amount.decimalPlaces() ?? 0));
};

// Keep the preview short without ever overstating the minimum or hiding a tiny output.
export const previewAmount = (value: string) => {
  const amount = new BigNumber(value);
  if (amount.gt(0) && amount.lt('0.0001')) {
    return amount.precision(5, BigNumber.ROUND_DOWN).toFormat();
  }
  return amount.toFormat(6, BigNumber.ROUND_DOWN);
};

export const unitRate = (received: string, paid: string) => {
  const rate = new BigNumber(received).div(paid);
  if (!rate.isFinite() || rate.isZero()) return '—';
  return rate.precision(8).toFormat();
};

export const isConversion = (from: string | undefined, to: string | undefined) => (
  !!CONFIG.DEX_WAE && ((from === 'AE' && to === CONFIG.DEX_WAE)
    || (to === 'AE' && from === CONFIG.DEX_WAE))
);
