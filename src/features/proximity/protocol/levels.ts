import { MAX_ACCURACY_M } from './constants';

export const LEVELS = ['off', 'country', 'city', 'neighborhood'] as const;
export type Level = (typeof LEVELS)[number];
export type MatchLevel = Exclude<Level, 'off'> | 'none';

/**
 * An area at some level of detail. Only the fields for `level` and coarser are
 * present; exact coordinates never appear.
 */
export interface Area {
  level: Level;
  country?: string;
  city?: string;
  neighborhood?: string;
}

const RANK: Record<Level | 'none', number> = {
  none: 0,
  off: 0,
  country: 1,
  city: 2,
  neighborhood: 3,
};

export function rank(level: Level | MatchLevel): number {
  return RANK[level];
}

export function isLevel(value: unknown): value is Level {
  return (LEVELS as readonly unknown[]).includes(value);
}

export function minLevel(a: Level, b: Level): Level {
  return rank(a) <= rank(b) ? a : b;
}

/** Finest level a fix with this accuracy radius supports. */
export function precisionForAccuracy(accuracyM: number | null | undefined): Level {
  if (accuracyM == null || !Number.isFinite(accuracyM) || accuracyM < 0) return 'country';
  if (accuracyM <= MAX_ACCURACY_M.neighborhood) return 'neighborhood';
  if (accuracyM <= MAX_ACCURACY_M.city) return 'city';
  return 'country';
}

/** Drops every field finer than `level`, so finer cells never reach a card. */
export function cutArea(area: Area, level: Level): Area {
  const target = minLevel(area.level, level);
  const cut: Area = { level: target };
  if (rank(target) >= rank('country')) cut.country = area.country;
  if (rank(target) >= rank('city')) cut.city = area.city;
  if (rank(target) >= rank('neighborhood')) cut.neighborhood = area.neighborhood;
  return cut;
}

export function sameArea(a: Area, b: Area): boolean {
  return (
    a.level === b.level
    && a.country === b.country
    && a.city === b.city
    && a.neighborhood === b.neighborhood
  );
}
