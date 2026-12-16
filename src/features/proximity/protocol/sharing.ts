import { FINER_AREA_HOLD_SEC, REFRESH_AFTER_SEC, SETTINGS_REFRESH_AFTER_SEC } from './constants';
import {
  type Area, cutArea, type Level, rank, sameArea,
} from './levels';
import type { SettingsPayload } from './payloads';

// Concurrent devices can tie before observing each other's messages.
export function nextSeq(nowMs: number, highestSeen: number): number {
  return Math.max(Math.floor(nowMs), highestSeen + 1);
}

/** The newest area any of our devices sent, from its self copy. */
export interface AreaCopy {
  area: Area;
  /** Seconds: the copy's seq / 1000. */
  at: number;
  /** Seconds: when a round last sent every friend a card. */
  refreshedAt: number;
}

/** Whether a round sends every friend a card, or only those whose cut changed. */
export function isFullRefresh(newest: AreaCopy | null, nowSec: number): boolean {
  return newest === null || nowSec - newest.refreshedAt >= REFRESH_AFTER_SEC;
}

/**
 * Whether this device should publish a round for the area of its latest fix:
 * the area changed, or a full refresh is due. A coarse fix that agrees with a
 * recent finer copy (another device, or a better fix a moment ago) must not
 * replace it with less detail.
 */
export function shouldPublishArea(current: Area, newest: AreaCopy | null, nowSec: number): boolean {
  if (current.level === 'off') return false;
  if (!newest) return true;
  const age = nowSec - newest.at;
  const coarser = rank(current.level) < rank(newest.area.level);
  if (
    coarser
    && age < FINER_AREA_HOLD_SEC
    && sameArea(current, cutArea(newest.area, current.level))
  ) {
    return false;
  }
  return !sameArea(current, newest.area) || isFullRefresh(newest, nowSec);
}

/**
 * Whether a friend at `level` gets a card in a round from `previous` to
 * `current` that isn't a full refresh: only when what they see changed. A
 * friend at a coarse level then can't tell when we move within it.
 */
export function cutChanged(current: Area, previous: Area, level: Level): boolean {
  return !sameArea(cutArea(current, level), cutArea(previous, level));
}

export function shouldRefreshSettings(lastSentAt: number | null, nowSec: number): boolean {
  return lastSentAt === null || nowSec - lastSentAt >= SETTINGS_REFRESH_AFTER_SEC;
}

/** Detail this friend may see, before the fix's own precision cuts it further. */
export function levelFor(settings: SettingsPayload, friend: string): Level {
  if (!settings.enabled) return 'off';
  return settings.levels[friend] ?? settings.default_level;
}

/** The card one friend gets from `area`: its fields cut to that friend's level. */
export function cardArea(area: Area, settings: SettingsPayload, friend: string): Area {
  return cutArea(area, levelFor(settings, friend));
}

/**
 * Friends a settings change switched to off. Each gets an 'off' card at once:
 * the card they hold would otherwise keep showing an area for up to 12 hours.
 * Only the diff counts, because no device knows what the others sent.
 */
export function withdrawn(
  before: SettingsPayload | null,
  after: SettingsPayload,
  friends: readonly string[],
): string[] {
  if (!before) return [];
  return friends.filter(
    (friend) => levelFor(before, friend) !== 'off' && levelFor(after, friend) === 'off',
  );
}
