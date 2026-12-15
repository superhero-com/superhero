import { editableSettings } from './engine';
import {
  type Level, type MatchLevel, matchFor, rank,
} from './protocol';
import type { NearbySnapshot, SettingsUpdate } from './service';

export type NearbyLevel = Exclude<MatchLevel, 'none'>;

/** Where a match puts a friend: "Bob is in your city" in a notice, "In your city" on the screen. */
export const MATCH_PLACE: Record<NearbyLevel, string> = {
  country: 'in your country',
  city: 'in your city',
  neighborhood: 'in your neighborhood',
};

export interface FriendRow {
  address: string;
  name: string | null;
  /** What this friend gets from us when sharing is on. */
  level: Level;
  /** Null when the friend follows the default level. */
  override: Level | null;
  /**
   * How close they are right now: their newest card against our area cut to
   * `level`, as notifications match.
   */
  match: MatchLevel;
}

/** Settings as the screen edits them; the preset until any device saved some. */
export function currentSettings(snapshot: NearbySnapshot | null): SettingsUpdate {
  return editableSettings(snapshot?.state.settings ?? null);
}

/**
 * Nearby friends first, finest match first, then by name. `settings` replaces
 * the stored ones, e.g. with a change that is still being saved.
 */
export function friendRows(
  snapshot: NearbySnapshot | null,
  nowSec: number,
  settings: SettingsUpdate = currentSettings(snapshot),
): FriendRow[] {
  if (!snapshot) return [];
  const { state, friends } = snapshot;
  return Object.values(friends)
    .map((friend) => {
      const card = state.cards[friend.pubkey];
      const override = settings.levels[friend.address] ?? null;
      const level = override ?? settings.default_level;
      return {
        address: friend.address,
        name: friend.name,
        level,
        override,
        match: settings.enabled && card ? matchFor(state.own, card, level, nowSec) : 'none',
      } satisfies FriendRow;
    })
    .sort(
      (a, b) => rank(b.match) - rank(a.match)
        || (a.name ?? a.address).localeCompare(b.name ?? b.address),
    );
}

export interface NearbyRow extends FriendRow {
  match: NearbyLevel;
  /** E.g. "In your city". */
  place: string;
}

/** The friends with a match right now, in the order of `rows`. */
export function nearbyRows(rows: readonly FriendRow[]): NearbyRow[] {
  return rows.flatMap((row) => {
    if (row.match === 'none') return [];
    const place = MATCH_PLACE[row.match];
    return [{ ...row, match: row.match, place: place[0].toUpperCase() + place.slice(1) }];
  });
}
