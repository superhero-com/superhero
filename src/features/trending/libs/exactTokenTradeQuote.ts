import BigNumber from 'bignumber.js';
import {
  bondingCurveAt, countForBuyBudget, countForSellProceeds, CURVE_UNIT,
  MAX_CURVE_AMOUNT, MINIMUM_TOKENS,
} from '@/utils/bondingCurve';

const AE_DECIMALS = 18;
const MAX_DECIMALS = 255;
const MAX_AMOUNT_DIGITS = MAX_CURVE_AMOUNT.toString().length;
export const MAX_TRADE_INPUT_LENGTH = 320;

function validDecimals(decimals: number) {
  return Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS;
}

export function parseTradeUnits(input: string, decimals = AE_DECIMALS): bigint | undefined {
  if (typeof input !== 'string' || input.length > MAX_TRADE_INPUT_LENGTH
    || !validDecimals(decimals)) return undefined;

  const match = /^(\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d+))?$/i.exec(input);
  if (!match) return undefined;
  const [, coefficient, exponent = '0'] = match;
  const [whole, fraction = ''] = coefficient.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+/, '');
  if (!digits) return 0n;

  const shift = Number(exponent) + decimals - fraction.length;
  const length = digits.length + shift;
  if (length < 1 || length > MAX_AMOUNT_DIGITS) return undefined;
  if (shift < 0 && /[1-9]/.test(digits.slice(length))) return undefined;
  const amount = BigInt(digits.slice(0, length).padEnd(length, '0'));
  return amount <= MAX_CURVE_AMOUNT ? amount : undefined;
}

export function formatTradeUnits(amount: bigint, decimals = AE_DECIMALS): string {
  if (!validDecimals(decimals)) throw new RangeError('Invalid token decimals');
  const scale = 10n ** BigInt(decimals);
  const whole = (amount / scale).toString();
  const fraction = (amount % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

export function calculateProtocolTokenReward(paidAe: bigint): bigint {
  return paidAe * 1000n;
}

function applySlippage(amount: bigint, slippage: number, isBuying: boolean): bigint {
  const percent = new BigNumber(slippage).toFixed();
  const decimals = percent.split('.')[1]?.length ?? 0;
  const denominator = 100n * 10n ** BigInt(decimals);
  const tolerance = BigInt(percent.replace('.', ''));
  if (isBuying) return (amount * (denominator + tolerance)) / denominator;
  return (amount * (denominator - tolerance) + denominator - 1n) / denominator;
}

export interface ExactTokenTradeQuote {
  tokenAmount: bigint;
  expectedAe: bigint;
  quotedAe: bigint;
  aeLimit: bigint;
  currentPrice: bigint;
  nextPrice: bigint;
}

interface TokenTradeQuoteInput {
  supply: string | null | undefined;
  decimals?: number | string;
  input: string;
  isBuying: boolean;
  isTokenA: boolean;
  slippage: number;
}

export function quoteTokenTrade({
  supply, decimals = AE_DECIMALS, input, isBuying, isTokenA, slippage,
}: TokenTradeQuoteInput): ExactTokenTradeQuote | undefined {
  const tokenDecimals = Number(decimals);
  if (!supply || !validDecimals(tokenDecimals)
    || !Number.isFinite(slippage) || slippage < 0 || slippage > 50) return undefined;

  const tokenInput = isTokenA !== isBuying;
  const entered = parseTradeUnits(input, tokenInput ? tokenDecimals : AE_DECIMALS);
  const totalSupply = parseTradeUnits(supply, 0);
  if (!entered || totalSupply === undefined) return undefined;

  const curve = bondingCurveAt(totalSupply);
  const valueOf = isBuying ? curve.buyCost : curve.sellProceeds;
  const step = 10n ** BigInt(Math.max(tokenDecimals - 2, 0));
  let tokenAmount = entered;
  if (!tokenInput) {
    tokenAmount = isBuying
      ? countForBuyBudget(entered, totalSupply, step, valueOf)
      : countForSellProceeds(entered, totalSupply, step, valueOf) ?? 0n;
  }
  const nextSupply = isBuying ? totalSupply + tokenAmount : totalSupply - tokenAmount;
  if (tokenAmount < MINIMUM_TOKENS || nextSupply < 0n || nextSupply > MAX_CURVE_AMOUNT) {
    return undefined;
  }

  const expectedAe = valueOf(tokenAmount);
  const quotedAe = tokenInput ? expectedAe : entered;
  const aeLimit = applySlippage(quotedAe, slippage, isBuying);
  if (expectedAe > MAX_CURVE_AMOUNT || aeLimit > MAX_CURVE_AMOUNT) return undefined;

  // The sale emits the fee-inclusive cost of one whole token for both PriceChange values.
  return {
    tokenAmount,
    expectedAe,
    quotedAe,
    aeLimit,
    currentPrice: curve.buyCost(CURVE_UNIT),
    nextPrice: bondingCurveAt(nextSupply).buyCost(CURVE_UNIT),
  };
}
