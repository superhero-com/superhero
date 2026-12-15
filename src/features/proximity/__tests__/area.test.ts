// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { areaFromFix, countryAt, fixLevel } from '../area';
import type { SettingsPayload } from '../protocol';
import { BERLIN, NOW } from '../protocol/__tests__/fixtures';

/** In BERLIN's neighborhood. */
const [lat, lng] = [52.5219, 13.4132];

describe('countryAt', () => {
  it('names the territory, not the state that governs it', async () => {
    expect(await countryAt(48.85, 2.35)).toBe('FR');
    expect(await countryAt(-21.1, 55.5)).toBe('RE');
    expect(await countryAt(22.3, 114.17)).toBe('HK');
    expect(await countryAt(64.2, -51.7)).toBe('GL');
  });

  it('has no country at sea', async () => {
    expect(await countryAt(30, -30)).toBeNull();
  });
});

describe('areaFromFix', () => {
  it('keeps only what the accuracy supports', async () => {
    expect(await areaFromFix({ lat, lng, accuracyM: 50 })).toEqual(BERLIN);
    expect(await areaFromFix({ lat, lng, accuracyM: 1000 })).toEqual(BERLIN);
    expect(await areaFromFix({ lat, lng, accuracyM: 1001 })).toEqual({
      level: 'city',
      country: 'DE',
      city: BERLIN.city,
    });
    expect(await areaFromFix({ lat, lng, accuracyM: 20_001 })).toEqual({
      level: 'country',
      country: 'DE',
    });
    expect(await areaFromFix({ lat, lng, accuracyM: null })).toEqual({ level: 'country', country: 'DE' });
  });

  it('has no area without a country', async () => {
    expect(await areaFromFix({ lat: 30, lng: -30, accuracyM: 10 })).toBeNull();
    expect(await areaFromFix({ lat, lng, accuracyM: 10 }, async () => null)).toBeNull();
  });
});

describe('fixLevel', () => {
  const settings = (patch: Partial<SettingsPayload>): SettingsPayload => ({
    v: 1,
    seq: NOW * 1000,
    enabled: true,
    default_level: 'country',
    levels: {},
    ...patch,
  });

  it('needs no fix while sharing is off', () => {
    expect(fixLevel(null)).toBe('off');
    expect(fixLevel(settings({ enabled: false, default_level: 'city' }))).toBe('off');
  });

  it('takes the finest level we share with anyone', () => {
    expect(fixLevel(settings({}))).toBe('country');
    expect(fixLevel(settings({ levels: { ak_1: 'city', ak_2: 'off' } }))).toBe('city');
    expect(fixLevel(settings({ default_level: 'off' }))).toBe('off');
    expect(fixLevel(settings({ default_level: 'off', levels: { ak_1: 'neighborhood' } }))).toBe(
      'neighborhood',
    );
  });
});
