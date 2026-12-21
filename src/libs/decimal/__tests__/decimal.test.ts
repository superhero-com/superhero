import BigNumber from 'bignumber.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { Decimal } from '..';

const ONE = 10n ** 18n;
const aettos = fc.bigInt({ min: 0n, max: 10n ** 40n });
const nonZeroAettos = fc.bigInt({ min: 1n, max: 10n ** 40n });

const fromAettos = (value: bigint) => Decimal.fromBigNumberString(value.toString());
const toAettos = (value: Decimal) => BigInt(value.bigNumber);
/** What an 18-decimal fixed point must hold for `text`: its value cut, never rounded, to 1e-18. */
const truncatedAettos = (text: string) => BigInt(
  new BigNumber(text).shiftedBy(18).integerValue(BigNumber.ROUND_DOWN).toFixed(),
);

describe('Decimal parsing', () => {
  it('reads plain decimal strings exactly, cutting digits past the 18th decimal', () => {
    const decimalText = fc.stringMatching(/^\d{1,30}(\.\d{0,30})?$/);
    fc.assert(fc.property(decimalText, (text) => {
      expect(toAettos(Decimal.from(text))).toBe(truncatedAettos(text));
    }));
  });

  it('reads any JavaScript number, including the exponent forms it prints', () => {
    // (1e-7).toString() is "1e-7" and (1e21).toString() is "1e+21": both reach Decimal.from.
    const amounts = fc.double({
      min: 0, max: 1e30, noNaN: true, noDefaultInfinity: true,
    });
    fc.assert(fc.property(amounts, (amount) => {
      expect(toAettos(Decimal.from(amount))).toBe(truncatedAettos(amount.toString()));
    }));
    expect(Decimal.from(1e-7).bigNumber).toBe('100000000000');
    expect(Decimal.from(1.5e-7).bigNumber).toBe('150000000000');
    expect(Decimal.from(1e21).bigNumber).toBe(`1${'0'.repeat(39)}`);
  });

  it('reads the exponent strings the API sends for large supplies', () => {
    expect(Decimal.from('1.49e+26').eq(Decimal.from(`149${'0'.repeat(24)}`))).toBe(true);
    expect(Decimal.from('2.5e-20').isZero).toBe(true);
  });

  it('never rounds an amount up to a value the user did not enter', () => {
    expect(Decimal.from('0.0000000000000000019').bigNumber).toBe('1');
    expect(Decimal.from('1.9999999999999999999').bigNumber).toBe('1999999999999999999');
  });

  it('turns text it cannot read into zero instead of throwing', () => {
    ['', 'abc', '1,5', '1.2.3', ' 1', '0x10', 'NaN', 'Infinity'].forEach((text) => {
      expect(Decimal.from(text).isZero, JSON.stringify(text)).toBe(true);
    });
    expect(Decimal.from(Number.NaN).isZero).toBe(true);
  });

  it('reads signed text as zero, so typed text never yields a negative amount', () => {
    expect(Decimal.from('-5.25').isZero).toBe(true);
    expect(Decimal.from(-5.25).isZero).toBe(true);
  });

  it('formats and reads back every amount without loss', () => {
    fc.assert(fc.property(aettos, (value) => {
      const text = fromAettos(value).toStringWithoutPrecision();
      expect(toAettos(Decimal.from(text))).toBe(value);
    }));
  });
});

describe('Decimal arithmetic', () => {
  it('adds and subtracts exactly', () => {
    fc.assert(fc.property(aettos, aettos, (a, b) => {
      expect(toAettos(fromAettos(a).add(fromAettos(b)))).toBe(a + b);
      expect(toAettos(fromAettos(a).sub(fromAettos(b)))).toBe(a - b);
    }));
  });

  it('multiplies and divides as 18-decimal fixed point, rounding toward zero', () => {
    fc.assert(fc.property(aettos, nonZeroAettos, (a, b) => {
      expect(toAettos(fromAettos(a).mul(fromAettos(b)))).toBe((a * b) / ONE);
      expect(toAettos(fromAettos(a).div(fromAettos(b)))).toBe((a * ONE) / b);
    }));
    expect(Decimal.from('0.1').mul('0.2').toStringWithoutPrecision()).toBe('0.02');
    expect(Decimal.from(1).div(3).bigNumber).toBe('333333333333333333');
  });

  it('accepts numbers and strings as operands', () => {
    const result = Decimal.from('1.5').add(2).sub('0.25')
      .mul(4)
      .div('2');
    expect(result.toString()).toBe('6.5');
  });

  it('answers division by zero with infinity, shown as ∞', () => {
    const quotient = Decimal.from(5).div(0);
    expect(quotient.infinite).toBeTruthy();
    expect(quotient.finite).toBeUndefined();
    expect(quotient.toString()).toBe('∞');
    expect(Decimal.from(5).div(1).infinite).toBeUndefined();
  });
});

describe('Decimal comparisons', () => {
  it('orders values the way their amounts are ordered', () => {
    fc.assert(fc.property(aettos, aettos, (a, b) => {
      const [x, y] = [fromAettos(a), fromAettos(b)];
      expect(x.lt(y)).toBe(a < b);
      expect(x.lte(y)).toBe(a <= b);
      expect(x.gt(y)).toBe(a > b);
      expect(x.gte(y)).toBe(a >= b);
      expect(x.eq(y)).toBe(a === b);
      expect(toAettos(Decimal.min(x, y))).toBe(a < b ? a : b);
      expect(toAettos(Decimal.max(x, y))).toBe(a > b ? a : b);
    }));
  });

  it('compares against numbers and strings', () => {
    expect(Decimal.from('1.000000000000000001').gt(1)).toBe(true);
    expect(Decimal.from(2).eq('2.000')).toBe(true);
    expect(Decimal.ZERO.isZero).toBe(true);
    expect(Decimal.ONE.nonZero).toBeTruthy();
  });
});

describe('Decimal display', () => {
  it('shows the first three significant decimals, cut rather than rounded up', () => {
    expect(Decimal.from('42').toString()).toBe('42');
    expect(Decimal.from('1.23456').toString()).toBe('1.234');
    expect(Decimal.from('1.999999').toString()).toBe('1.999');
    expect(Decimal.from('0.000012345').toString()).toBe('0.0000123');
    expect(Decimal.from('1234567.5').toString()).toBe('1234567.5');
  });

  it('rounds half up at a fixed precision, carrying into the integer part', () => {
    expect(Decimal.from('1.005').toString(2)).toBe('1.01');
    expect(Decimal.from('1.004').toString(2)).toBe('1.00');
    expect(Decimal.from('0.999').toString(2)).toBe('1.00');
    expect(Decimal.from('2.5').toString(0)).toBe('3');
    expect(() => Decimal.from(1).toString(-1)).toThrow('precision must not be negative');
  });

  it('shows every stored decimal when asked for full precision', () => {
    expect(Decimal.from('0.000000000000000001').toStringWithoutPrecision())
      .toBe('0.000000000000000001');
    expect(Decimal.from('7').toStringWithoutPrecision()).toBe('7');
  });

  it('groups thousands', () => {
    expect(Decimal.from('999').prettify()).toBe('999');
    expect(Decimal.from('1000').prettify()).toBe('1,000');
    expect(Decimal.from('1234567.891').prettify(2)).toBe('1,234,567.89');
    expect(Decimal.from('1234567.891').prettify()).toBe('1,234,567.891');
    expect(Decimal.from('1234567.000000000000000001').prettifyWithMaxPrecision())
      .toBe('1,234,567.000000000000000001');
  });

  it('shortens large volumes to three significant digits with a magnitude', () => {
    expect(Decimal.from(999).shorten()).toBe('999');
    expect(Decimal.from(1234).shorten()).toBe('1.23K');
    expect(Decimal.from(1_500_000).shorten()).toBe('1.50M');
    expect(Decimal.from(12_345_678).shorten()).toBe('12.3M');
    expect(Decimal.from(123_456_789).shorten()).toBe('123M');
    expect(Decimal.from(2.5e9).shorten()).toBe('2.50B');
    expect(Decimal.from(7e12).shorten()).toBe('7.00T');
  });

  it('keeps the sign of a negative result', () => {
    expect(Decimal.from(1).sub('2.25').toString()).toBe('-1.25');
    expect(Decimal.ZERO.sub('0.5').toString()).toBe('-0.5');
    expect(Decimal.ZERO.sub('0.999').toString(2)).toBe('-1.00');
    expect(Decimal.from(1).sub('1235.5').prettify(2)).toBe('-1,234.50');
    expect(Decimal.from(1).sub('2.25').toStringWithoutPrecision()).toBe('-1.25');
    expect(Decimal.ZERO.sub(1234).shorten()).toBe('-1.23K');
    expect(Decimal.ZERO.sub('2.5').smartPrettify()).toBe('-2.5');
    expect(Decimal.ZERO.sub('2.5').moneyPrettify()).toBe('-2.50');
  });

  it('formats a negative result as its magnitude with a minus sign, whatever the format', () => {
    const precision = fc.integer({ min: 0, max: 18 });
    fc.assert(fc.property(aettos, nonZeroAettos, precision, (a, b, p) => {
      const negative = fromAettos(a).sub(fromAettos(a + b));
      const magnitude = fromAettos(b);
      expect(negative.toString()).toBe(`-${magnitude.toString()}`);
      expect(negative.toString(p)).toBe(`-${magnitude.toString(p)}`);
      expect(negative.toStringWithoutPrecision()).toBe(`-${magnitude.toStringWithoutPrecision()}`);
      expect(negative.prettify(p)).toBe(`-${magnitude.prettify(p)}`);
      expect(negative.smartPrettify()).toBe(`-${magnitude.smartPrettify()}`);
      expect(negative.moneyPrettify()).toBe(`-${magnitude.moneyPrettify()}`);
      expect(negative.shorten()).toBe(`-${magnitude.shorten()}`);
    }));
  });
});
