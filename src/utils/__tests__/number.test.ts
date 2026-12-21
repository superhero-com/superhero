import { describe, expect, it } from 'vitest';

import { formatSignedPercent } from '../number';

describe('formatSignedPercent', () => {
  it.each([
    [3.1, '+3.10%'],
    ['3.1', '+3.10%'],
    ['-5.25', '-5.25%'],
    [-5.25, '-5.25%'],
    [0, '+0.00%'],
    ['0', '+0.00%'],
    ['+2', '+2.00%'],
    ['-0.999', '-1.00%'],
  ])('shows %j as %s', (value, shown) => {
    expect(formatSignedPercent(value)).toBe(shown);
  });

  it('rounds the digits as written, not the nearest float', () => {
    // Number('1.004999999999999999') is 1.005.
    expect(formatSignedPercent('1.004999999999999999')).toBe('+1.00%');
    expect(formatSignedPercent('-1.004999999999999999')).toBe('-1.00%');
  });

  it('keeps the sign of a fall too small to show', () => {
    expect(formatSignedPercent('-0.001')).toBe('-0.00%');
    expect(formatSignedPercent(-0.001)).toBe('-0.00%');
  });

  it('groups thousands', () => {
    expect(formatSignedPercent('1234567.891')).toBe('+1,234,567.89%');
    expect(formatSignedPercent('-1234567.891')).toBe('-1,234,567.89%');
  });

  it('reads exponent forms', () => {
    expect(formatSignedPercent('-1e-7')).toBe('-0.00%');
    expect(formatSignedPercent(-1e-7)).toBe('-0.00%');
    expect(formatSignedPercent('-1.5E+2')).toBe('-150.00%');
    expect(formatSignedPercent(1e21)).toBe('+1,000,000,000,000,000,000,000.00%');
  });

  it('keeps the sign of a fall smaller than the smallest float', () => {
    // Number('-1e-400') is -0.
    expect(formatSignedPercent('-1e-400')).toBe('-0.00%');
  });

  it('reads a large exponent without writing out its digits', () => {
    expect(formatSignedPercent('1e-300000')).toBe('+0.00%');
    expect(formatSignedPercent('0e999999999')).toBe('+0.00%');
  });

  it.each([
    undefined, null, '', '  ', 'abc', '5%', 'NaN', 'Infinity', Number.NaN, -Infinity, {}, [],
  ])('shows nothing for %j', (value) => {
    expect(formatSignedPercent(value)).toBeNull();
  });
});
