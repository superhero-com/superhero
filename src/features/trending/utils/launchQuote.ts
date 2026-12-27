import {
  bondingCurveAt, countForBuyBudget, MAX_CURVE_AMOUNT, MINIMUM_TOKENS,
} from '@/utils/bondingCurve';
import { Decimal } from '@/libs/decimal';
import {
  calculateProtocolTokenReward, formatTradeUnits, parseTradeUnits,
} from '../libs/exactTokenTradeQuote';

const curve = bondingCurveAt(0n);
const empty = {
  tokens: Decimal.ZERO, cost: Decimal.ZERO, count: '0', reward: undefined,
};

/** Quote the first purchase from zero supply. Keep the count exact through to the SDK. */
export function launchQuote(value: string, mode: 'AE' | 'TOKEN') {
  if (!value) return { ...empty, error: null };
  if (!/^(?:\d+(?:[.,]\d{0,18})?|[.,]\d{1,18})$/.test(value)) {
    return { ...empty, error: 'invalid' };
  }
  const units = parseTradeUnits(value.replace(',', '.'));
  if (units == null) return { ...empty, error: 'range' };
  if (!units) return { ...empty, error: null };
  const tokens = mode === 'AE' ? countForBuyBudget(units, 0n, 1n, curve.buyCost) : units;
  const cost = curve.buyCost(tokens);
  if (tokens < MINIMUM_TOKENS || !cost || cost > MAX_CURVE_AMOUNT) {
    return { ...empty, error: 'range' };
  }
  const count = formatTradeUnits(tokens);
  return {
    count,
    tokens: Decimal.from(count),
    cost: Decimal.from(formatTradeUnits(cost)),
    error: null,
    reward: Decimal.from(formatTradeUnits(calculateProtocolTokenReward(cost))).prettify(),
  };
}
