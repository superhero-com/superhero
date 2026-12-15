import type * as CountryCoder from '@rapideditor/country-coder';

import {
  type Area,
  cellsAt,
  cutArea,
  type Level,
  precisionForAccuracy,
  rank,
  type SettingsPayload,
} from './protocol';

export interface Fix {
  lat: number;
  lng: number;
  /** Radius in meters; null when the platform didn't say. */
  accuracyM: number | null;
}

let countryCoder: Promise<typeof CountryCoder> | undefined;

/**
 * Loaded on the first fix, not with the page: it is large, and indexes the
 * world's borders when it loads.
 */
function loadCountryCoder(): Promise<typeof CountryCoder> {
  countryCoder ??= import('@rapideditor/country-coder').catch((error: unknown) => {
    countryCoder = undefined;
    throw error;
  });
  return countryCoder;
}

/**
 * The territory, not the sovereign state, so Réunion is RE rather than FR:
 * otherwise a friend 9,000 km away would be "in your country". Offline, since
 * a geocoder would learn the exact position.
 */
export async function countryAt(lat: number, lng: number): Promise<string | null> {
  const code = (await loadCountryCoder()).iso1A2Code([lng, lat], { level: 'territory' });
  return code && /^[A-Z]{2}$/.test(code) ? code : null;
}

/** Our area for a fix, cut to what its accuracy supports; null at sea. */
export async function areaFromFix(fix: Fix, countryOf = countryAt): Promise<Area | null> {
  const country = await countryOf(fix.lat, fix.lng);
  if (!country) return null;
  const { city, neighborhood } = cellsAt(fix.lat, fix.lng);
  return cutArea(
    {
      level: 'neighborhood', country, city, neighborhood,
    },
    precisionForAccuracy(fix.accuracyM),
  );
}

/**
 * How precise a fix needs to be: the finest level we share with anyone. Each
 * friend's card is matched against our area cut to the level we share with
 * them, so a friend's finer card needs nothing finer. More only costs battery.
 */
export function fixLevel(settings: SettingsPayload | null): Level {
  if (!settings?.enabled) return 'off';
  const levels = [settings.default_level, ...Object.values(settings.levels)];
  return levels.reduce<Level>((finest, level) => (rank(level) > rank(finest) ? level : finest), 'off');
}
