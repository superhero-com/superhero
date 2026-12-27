import {
  bondingCurveAt, countForBuyBudget, MAX_CURVE_AMOUNT, MINIMUM_TOKENS,
} from '@/utils/bondingCurve';
import { Decimal } from '@/libs/decimal';
import {
  calculateProtocolTokenReward, formatTradeUnits, parseTradeUnits,
} from '../libs/exactTokenTradeQuote';

const curve = bondingCurveAt(0n);
const empty = {
  tokens: Decimal.ZERO,
  cost: Decimal.ZERO,
  count: '0',
  reward: undefined,
  tokenUnits: 0n,
  costUnits: 0n,
  sendUnits: 0n,
};

/** Quote the first purchase from zero supply. Keep the count exact through to the SDK. */
export function launchQuote(value: string, mode: 'AE' | 'TOKEN') {
  if (!value) return { ...empty, error: 'requiredBuy' };
  if (!/^(?:\d+(?:[.,]\d{0,18})?|[.,]\d{1,18})$/.test(value)) {
    return { ...empty, error: 'invalid' };
  }
  const units = parseTradeUnits(value.replace(',', '.'));
  if (units == null) return { ...empty, error: 'range' };
  if (!units) return { ...empty, error: 'requiredBuy' };
  const tokens = mode === 'AE' ? countForBuyBudget(units, 0n, 1n, curve.buyCost) : units;
  const cost = curve.buyCost(tokens);
  if (tokens < MINIMUM_TOKENS || !cost || cost > MAX_CURVE_AMOUNT) {
    return { ...empty, error: 'range' };
  }
  const count = formatTradeUnits(tokens);
  return {
    count,
    tokenUnits: tokens,
    costUnits: cost,
    // The SDK rounds its 0.5% referral amount up. The factory refunds any
    // extra unit, so simulate that branch while quoting the actual cost.
    sendUnits: cost + (curve.buyPrice(tokens) % 200n === 0n ? 0n : 1n),
    tokens: Decimal.from(count),
    cost: Decimal.from(formatTradeUnits(cost)),
    error: null,
    reward: Decimal.from(formatTradeUnits(calculateProtocolTokenReward(cost))).prettify(),
  };
}
