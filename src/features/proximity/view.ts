import { editableSettings } from './engine';
import { MATCH_PLACE, type NearbyLevel } from './labels';
import {
  type Level, type MatchLevel, matchFor, type OwnArea, rank,
} from './protocol';
import { cleanPublicName } from './public-name';
import type { NearbySnapshot, SettingsUpdate } from './service';

export interface FriendRow {
  address: string;
  /** Their chat key, verified on-chain: what a "Message" button opens. */
  pubkey: string;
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

const label = (row: FriendRow) => row.name ?? row.address;

/**
 * Nearby friends first, finest match first, then by name. `own` is this
 * session's area: the stored one may come from another device or another day.
 * `settings` replaces the stored ones, e.g. with a change still being saved.
 */
export function friendRows(
  snapshot: NearbySnapshot | null,
  nowSec: number,
  own: OwnArea | null,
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
        pubkey: friend.pubkey,
        name: cleanPublicName(friend.name, friend.address),
        level,
        override,
        match: settings.enabled && card ? matchFor(own, card, level, nowSec) : 'none',
      } satisfies FriendRow;
    })
    .sort((a, b) => rank(b.match) - rank(a.match) || label(a).localeCompare(label(b)));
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

/** The friends near `own` now, by the stored settings, closest first. */
export function nearbyNow(snapshot: NearbySnapshot, own: OwnArea): NearbyRow[] {
  return nearbyRows(friendRows(snapshot, Math.floor(Date.now() / 1000), own));
}

/** The friends who get an area from us while sharing is on. */
export function canSeeRows(rows: readonly FriendRow[]): FriendRow[] {
  return rows.filter((row) => row.level !== 'off');
}

/** Alphabetical, for lists where how close someone is doesn't matter. */
function byName(rows: readonly FriendRow[]): FriendRow[] {
  return [...rows].sort((a, b) => label(a).localeCompare(label(b)));
}

/** The friends with a level of their own, by name. */
export function customRows(rows: readonly FriendRow[]): FriendRow[] {
  return byName(rows.filter((row) => row.override !== null));
}

/**
 * The per-friend levels page: friends matching `query` (name or address, case
 * ignored), split into those with a level of their own and the rest.
 */
export function friendLevelGroups(
  rows: readonly FriendRow[],
  query: string,
): { changed: FriendRow[]; same: FriendRow[] } {
  const needle = query.trim().toLowerCase();
  const shown = byName(rows.filter((row) => !needle
    || row.address.toLowerCase().includes(needle)
    || !!row.name?.toLowerCase().includes(needle)));
  return {
    changed: shown.filter((row) => row.override !== null),
    same: shown.filter((row) => row.override === null),
  };
}
