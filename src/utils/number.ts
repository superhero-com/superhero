import BigNumber from 'bignumber.js';

// Generic formatter used across the app (cards, leaderboards, etc.)
export function formatNumber(num: number | string | undefined, decimals = 2) {
  const n = Number(num);
  if (!Number.isFinite(n) || n === 0) return '0';

  const negative = n < 0;
  const value = Math.abs(n);

  let formatted: string;

  // Handle very small magnitudes symmetrically for positive/negative values.
  // For |n| < 10^-decimals, show as "< threshold" or ">-threshold" instead of 0.00 / -0.00.
  const threshold = 10 ** -decimals;
  const thresholdStr = threshold.toFixed(decimals);
  if (value < threshold) {
    return negative ? `>-${thresholdStr}` : `< ${thresholdStr}`;
  }

  if (value < 1000) {
    formatted = value.toFixed(decimals);
  } else if (value < 1_000_000) {
    formatted = `${(value / 1_000).toFixed(1)}K`;
  } else if (value < 1_000_000_000) {
    formatted = `${(value / 1_000_000).toFixed(1)}M`;
  } else {
    formatted = `${(value / 1_000_000_000).toFixed(1)}B`;
  }

  return negative ? `-${formatted}` : formatted;
}

// Compact formatter for K/M/B notation with configurable precision.
export function formatCompactNumber(
  num: number | string | undefined,
  decimals = 2,
  compactDecimals = 2,
) {
  const n = Number(num);
  if (!Number.isFinite(n) || n === 0) return '0';
  const negative = n < 0;
  const value = Math.abs(n);

  let formatted: string;
  if (value < 1_000) {
    formatted = value.toFixed(decimals);
  } else if (value < 1_000_000) {
    formatted = `${(value / 1_000).toFixed(compactDecimals)}K`;
  } else if (value < 1_000_000_000) {
    formatted = `${(value / 1_000_000).toFixed(compactDecimals)}M`;
  } else {
    formatted = `${(value / 1_000_000_000).toFixed(compactDecimals)}B`;
  }

  return negative ? `-${formatted}` : formatted;
}

// Parse numeric API values while treating missing/empty as null.
export function toOptionalFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const Percent = BigNumber.clone({
  ROUNDING_MODE: BigNumber.ROUND_HALF_UP,
  FORMAT: { decimalSeparator: '.', groupSeparator: ',', groupSize: 3 },
});

/**
 * A percentage change that starts with its sign, like "+3.10%", so callers can colour it by that.
 * Null unless `value` is a finite number.
 */
export function formatSignedPercent(value: unknown): string | null {
  if (toOptionalFiniteNumber(value) === null) return null;
  // Number() turns 1.004999999999999999 into 1.005, which rounds up, and Decimal multiplies an
  // exponent out digit by digit, which takes seconds for 1e-300000.
  const percent = new Percent(String(value).trim());
  if (!percent.isFinite()) return null;
  return `${percent.isNegative() ? '-' : '+'}${percent.abs().toFormat(2)}%`;
}
