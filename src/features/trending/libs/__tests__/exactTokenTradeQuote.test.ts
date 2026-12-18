import { describe, expect, it } from 'vitest';
import { buyPrice, CONTRACT_VECTORS, sellReturn } from '@/__tests__/helpers/bondingCurveContract';
import {
  calculateProtocolTokenReward, formatTradeUnits, parseTradeUnits, quoteTokenTrade,
} from '../exactTokenTradeQuote';

const CENT = 10n ** 16n;

describe('exact token trade quotes', () => {
  it.each(CONTRACT_VECTORS)('matches contract pricing at supply $supply for $amount units', ({
    supply, amount, sellReturn: expectedReturn,
  }) => {
    const input = formatTradeUnits(amount);
    const buy = quoteTokenTrade({
      input, supply: supply.toString(), isBuying: true, isTokenA: false, slippage: 0,
    });
    const sell = quoteTokenTrade({
      input, supply: (supply + amount).toString(), isBuying: false, isTokenA: true, slippage: 0,
    });
    expect(buy?.tokenAmount).toBe(amount);
    expect(buy?.aeLimit).toBe(buyPrice(supply, amount));
    expect(sell?.tokenAmount).toBe(amount);
    expect(sell?.aeLimit).toBe(expectedReturn);
  });

  it('rounds the inverse buy down to a token cent and keeps every digit of the AE cap', () => {
    const input = '0.999999999999999999';
    const supply = 5_000_000n * 10n ** 18n;
    const result = quoteTokenTrade({
      input, supply: supply.toString(), isBuying: true, isTokenA: true, slippage: 0,
    });
    const limit = 999999999999999999n;
    expect(result?.aeLimit).toBe(limit);
    expect(result?.quotedAe).toBe(limit);
    const count = result!.tokenAmount;
    expect(count % CENT).toBe(0n);
    expect(result?.expectedAe).toBe(buyPrice(supply, count));
    expect(buyPrice(supply, count)).toBeLessThanOrEqual(limit);
    expect(buyPrice(supply, count + CENT)).toBeGreaterThan(limit);
  });

  it('rounds the inverse sell up and uses the requested return as the limit', () => {
    const input = '5.000000000000000001';
    const supply = 5_000_000n * 10n ** 18n;
    const result = quoteTokenTrade({
      input, supply: supply.toString(), isBuying: false, isTokenA: false, slippage: 0,
    });
    const limit = 5000000000000000001n;
    expect(result?.aeLimit).toBe(limit);
    const count = result!.tokenAmount;
    expect(count % CENT).toBe(0n);
    expect(result?.expectedAe).toBe(sellReturn(supply, count));
    expect(sellReturn(supply, count)).toBeGreaterThanOrEqual(limit);
    expect(sellReturn(supply, count - CENT)).toBeLessThan(limit);
  });

  it('rounds slippage down for an attachment and up for a minimum', () => {
    const input = '0.999999999999999999';
    const supply = (5_000_000n * 10n ** 18n).toString();
    const buy = quoteTokenTrade({
      input, supply, isBuying: true, isTokenA: true, slippage: 0.5,
    });
    const sell = quoteTokenTrade({
      input, supply, isBuying: false, isTokenA: false, slippage: 0.5,
    });
    expect(buy?.aeLimit).toBe(1004999999999999998n);
    expect(sell?.aeLimit).toBe(995000000000000000n);
  });

  it.each([
    ['1.49601664536604485348360192e+26', '149601664536604485348360192'],
    ['1.90470313875030515162660576e+26', '190470313875030515162660576'],
    ['2.67458454e+24', '2674584540000000000000000'],
  ])('quotes the individual token supply %s exactly', (supply, integer) => {
    const order = {
      input: '1', isBuying: true, isTokenA: true, slippage: 0.5,
    };
    const quote = quoteTokenTrade({ ...order, supply });
    expect(quote).toBeDefined();
    expect(quote).toEqual(quoteTokenTrade({ ...order, supply: integer }));
  });

  it('uses the contract unit prices and the AE actually paid for rewards', () => {
    const supply = 149601664536604485348360192n;
    const unit = 10n ** 18n;
    const quote = quoteTokenTrade({
      supply: supply.toString(), input: '1', isBuying: true, isTokenA: true, slippage: 5,
    })!;
    expect(quote.currentPrice).toBe(buyPrice(supply, unit));
    expect(quote.nextPrice).toBe(buyPrice(supply + quote.tokenAmount, unit));
    expect(100 * (Number(quote.nextPrice - quote.currentPrice) / Number(quote.currentPrice)))
      .toBeCloseTo(0.00037, 6);
    expect(Number(formatTradeUnits(calculateProtocolTokenReward(quote.expectedAe))))
      .toBeCloseTo(999.97, 2);

    const sell = quoteTokenTrade({
      supply: supply.toString(), input: '1', isBuying: false, isTokenA: false, slippage: 0,
    })!;
    expect(sell.currentPrice).toBe(quote.currentPrice);
    expect(sell.nextPrice).toBe(buyPrice(supply - sell.tokenAmount, unit));
  });

  it('bounds raw and scaled amounts before generating a quote', () => {
    const limit = 2n ** 128n - 1n;
    expect(parseTradeUnits(limit.toString(), 0)).toBe(limit);
    expect(parseTradeUnits((limit + 1n).toString(), 0)).toBeUndefined();
    expect(parseTradeUnits('1'.repeat(10_000))).toBeUndefined();
    expect(parseTradeUnits('1e+1000000000')).toBeUndefined();
    expect(parseTradeUnits('1e-1000000000')).toBeUndefined();
    expect(parseTradeUnits('10e-19')).toBe(1n);
    expect(() => formatTradeUnits(1n, 1_000_000_000)).toThrow(RangeError);

    const order = {
      input: '1', isBuying: true, isTokenA: true, slippage: 0,
    };
    expect(quoteTokenTrade({ ...order, supply: '1e-1' })).toBeUndefined();
    expect(quoteTokenTrade({ ...order, supply: '1e+1000000000' })).toBeUndefined();
    expect(quoteTokenTrade({ ...order, supply: '1'.repeat(10_000) })).toBeUndefined();
    expect(quoteTokenTrade({ ...order, supply: '0', input: '1'.repeat(10_000) })).toBeUndefined();
  });

  it('rejects unrepresentable inputs, values under the contract minimum and impossible sells', () => {
    expect(parseTradeUnits('.5000000000000000000')).toBe(500000000000000000n);
    expect(parseTradeUnits('0.9999999999999999999')).toBeUndefined();
    expect(parseTradeUnits('0.0000000000000000001')).toBeUndefined();
    const buy = {
      supply: '0', isBuying: true, isTokenA: false, slippage: 0,
    };
    expect(quoteTokenTrade({ ...buy, input: '.' })).toBeUndefined();
    expect(quoteTokenTrade({ ...buy, input: '0.000000999999999999' })).toBeUndefined();
    expect(quoteTokenTrade({ ...buy, supply: undefined, input: '100' })).toBeUndefined();
    expect(quoteTokenTrade({ ...buy, isBuying: false, input: '100' })).toBeUndefined();
  });

  it.each([NaN, Infinity, -1, 51])('rejects invalid slippage %s', (slippage) => {
    expect(quoteTokenTrade({
      supply: '0', input: '1', isBuying: true, isTokenA: true, slippage,
    })).toBeUndefined();
  });
});
