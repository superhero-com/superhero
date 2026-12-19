import BigNumber from 'bignumber.js';

export const CURVE_UNIT = 10n ** 18n;
export const MINIMUM_TOKENS = 10n ** 12n;
// Keep synchronous quotes bounded with room for more than 10^20 whole units.
export const MAX_CURVE_AMOUNT = 2n ** 128n - 1n;

const AMPLITUDE = 10n ** 15n;
const RATE = 10n ** 10n;
const INITIAL_PRICE = 10n ** 11n;
const DECIMALS = new BigNumber(CURVE_UNIT.toString());
const MAX_AMOUNT = new BigNumber(MAX_CURVE_AMOUNT.toString());

// BondingCurveExponential.aes truncates each term and stops after degree 100.
function curveIntegral(supply: bigint): bigint {
  const exponent = RATE * supply;
  const precision = CURVE_UNIT * CURVE_UNIT;
  let term = exponent;
  let sum = 0n;
  for (let degree = 2n; degree <= 100n && term > 0n; degree += 1n) {
    term = (term * exponent) / (degree * precision);
    sum += term;
  }
  return sum;
}

function basePrice(count: bigint, integralDifference: bigint): bigint {
  return (INITIAL_PRICE * count) / CURVE_UNIT
    + (AMPLITUDE * integralDifference) / (RATE * CURVE_UNIT);
}

export function bondingCurveAt(supply: bigint) {
  const start = curveIntegral(supply);
  const buyPrice = (count: bigint) => basePrice(count, curveIntegral(supply + count) - start);
  return {
    buyPrice,
    buyCost(count: bigint) {
      const price = buyPrice(count);
      return price + (price * 500n) / 100000n;
    },
    sellProceeds(count: bigint) {
      const price = basePrice(count, start - curveIntegral(supply - count));
      return (price * 9950n) / 10000n;
    },
  };
}

function bisect(lastTrue: bigint, firstFalse: bigint, predicate: (value: bigint) => boolean) {
  let low = lastTrue;
  let high = firstFalse;
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (predicate(middle)) low = middle; else high = middle;
  }
  return { low, high };
}

export function countForBuyBudget(
  budget: bigint,
  supply: bigint,
  step: bigint,
  cost: (count: bigint) => bigint,
) {
  const maxSteps = (MAX_CURVE_AMOUNT - supply) / step;
  const fits = (steps: bigint) => steps <= maxSteps && cost(steps * step) <= budget;
  let low = 0n;
  let high = 1n;
  while (fits(high)) {
    low = high;
    high *= 2n;
  }
  return bisect(low, high, fits).low * step;
}

export function countForSellProceeds(
  target: bigint,
  supply: bigint,
  step: bigint,
  proceeds: (count: bigint) => bigint,
) {
  if (supply < MINIMUM_TOKENS || proceeds(supply) < target) return undefined;
  const highestStep = (supply + step - 1n) / step;
  const { high } = bisect(0n, highestStep, (steps) => {
    const count = steps * step;
    return count < MINIMUM_TOKENS || proceeds(count) < target;
  });
  const count = high * step;
  return count > supply ? supply : count;
}

export function toDecimals(amount: number | string, decimals: number | string = 18): BigNumber {
  return new BigNumber(amount).multipliedBy(new BigNumber(10).pow(Number(decimals) || 18));
}

export function toAe(aettos: BigNumber | string | number): number {
  const n = BigNumber.isBigNumber(aettos) ? (aettos as BigNumber) : new BigNumber(aettos);
  return Number(n.dividedBy(DECIMALS).toFixed(18));
}

function toCurveUnits(amount: BigNumber): bigint | undefined {
  if (!amount.isFinite() || amount.lt(0) || amount.gt(MAX_AMOUNT)) return undefined;
  return BigInt(amount.toFixed(0, BigNumber.ROUND_DOWN));
}

function priceFor(
  supplyAettos: BigNumber,
  countAettos: BigNumber,
  method: 'buyPrice' | 'buyCost' | 'sellProceeds',
): BigNumber {
  const supply = toCurveUnits(supplyAettos);
  const count = toCurveUnits(countAettos);
  if (supply === undefined || count === undefined
    || (method === 'sellProceeds' ? count > supply : count + supply > MAX_CURVE_AMOUNT)) {
    return new BigNumber(0);
  }
  return new BigNumber(bondingCurveAt(supply)[method](count).toString());
}

export function calculateBuyPrice(supplyAettos: BigNumber, countAettos: BigNumber): BigNumber {
  return priceFor(supplyAettos, countAettos, 'buyPrice');
}

export function calculateBuyPriceWithAffiliationFee(
  supplyAettos: BigNumber,
  countAettos: BigNumber,
): BigNumber {
  return priceFor(supplyAettos, countAettos, 'buyCost');
}

export function calculateSellReturn(supplyAettos: BigNumber, countAettos: BigNumber): BigNumber {
  return priceFor(supplyAettos, countAettos, 'sellProceeds');
}

export function calculateBuyTokensFromAE(supplyAettos: BigNumber, aeAmount: number): BigNumber {
  const supply = toCurveUnits(supplyAettos);
  const budget = toCurveUnits(toDecimals(aeAmount));
  if (supply === undefined || !budget) return new BigNumber(0);
  const count = countForBuyBudget(budget, supply, 1n, bondingCurveAt(supply).buyCost);
  return new BigNumber(count.toString()).shiftedBy(-18);
}

export function calculateSellTokensFromAE(supplyAettos: BigNumber, aeAmount: number): BigNumber {
  const supply = toCurveUnits(supplyAettos);
  const target = toCurveUnits(toDecimals(aeAmount));
  if (!supply || !target) return new BigNumber(0);
  const { sellProceeds } = bondingCurveAt(supply);
  const count = countForSellProceeds(target, supply, 1n, sellProceeds) ?? supply;
  return new BigNumber(count.toString()).shiftedBy(-18);
}
