// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { cutArea, minLevel, precisionForAccuracy } from '../levels';
import { BERLIN } from './fixtures';

describe('levels', () => {
  it('limits detail to what the fix accuracy supports', () => {
    expect(precisionForAccuracy(1000)).toBe('neighborhood');
    expect(precisionForAccuracy(1001)).toBe('city');
    expect(precisionForAccuracy(20000)).toBe('city');
    expect(precisionForAccuracy(20001)).toBe('country');
    expect(precisionForAccuracy(null)).toBe('country');
    expect(precisionForAccuracy(Number.NaN)).toBe('country');
    expect(precisionForAccuracy(-5)).toBe('country');
  });

  it('cuts an area down but never up', () => {
    expect(cutArea(BERLIN, 'city')).toEqual({ level: 'city', country: 'DE', city: '47a84c' });
    expect(cutArea(BERLIN, 'off')).toEqual({ level: 'off' });
    const city = cutArea(BERLIN, 'city');
    expect(cutArea(city, 'neighborhood')).toEqual(city);
    expect(minLevel('neighborhood', 'country')).toBe('country');
  });
});
