import { sameOrNeighbor } from './cells';
import { EPISODE_GAP_SEC, OWN_AREA_MAX_AGE_SEC } from './constants';
import {
  type Area, cutArea, type Level, type MatchLevel, rank,
} from './levels';
import type { CardPayload, NotifiedPayload } from './payloads';

export interface OwnArea {
  area: Area;
  /** Seconds: when the fix (or the self copy it came from) was taken. */
  at: number;
}

/** Cards replace older cards from the same sender only. */
export function isNewer(card: CardPayload, stored: CardPayload | undefined): boolean {
  return stored === undefined || card.seq > stored.seq;
}

/**
 * Finest level both areas share. Neighboring cells count as the same area, so
 * two friends a street apart across a cell edge still match.
 */
export function matchLevel(own: OwnArea | null, card: CardPayload, nowSec: number): MatchLevel {
  if (!own || nowSec - own.at >= OWN_AREA_MAX_AGE_SEC || card.valid_until <= nowSec) return 'none';
  const { area } = own;
  if (
    area.neighborhood
    && card.neighborhood
    && sameOrNeighbor(area.neighborhood, card.neighborhood)
  ) {
    return 'neighborhood';
  }
  if (area.city && card.city && sameOrNeighbor(area.city, card.city)) return 'city';
  if (area.country && card.country && area.country === card.country) return 'country';
  return 'none';
}

/**
 * The match a friend's card may cause: our area cut to the level we share with
 * them, so a notice never tells a friend's card more than our own card tells
 * them. Cut, not capped: neighbors across a border share no country.
 */
export function matchFor(
  own: OwnArea | null,
  card: CardPayload,
  level: Level,
  nowSec: number,
): MatchLevel {
  return matchLevel(own && { ...own, area: cutArea(own.area, level) }, card, nowSec);
}

/** Per friend: the finest level already notified in the current episode. */
export interface Episode {
  level: MatchLevel;
  startedAt: number | null;
  lastMatchAt: number | null;
}

export const NO_EPISODE: Episode = { level: 'none', startedAt: null, lastMatchAt: null };

/**
 * Notifies when a match starts or gets finer, never twice for the same level.
 * An episode ends after a day without any match, so a friend who stays in the
 * same country is announced once, not on every refresh.
 */
export function stepEpisode(
  episode: Episode,
  match: MatchLevel,
  nowSec: number,
): { episode: Episode; notify: boolean } {
  const ended = episode.lastMatchAt !== null && nowSec - episode.lastMatchAt >= EPISODE_GAP_SEC;
  const current = ended ? NO_EPISODE : episode;
  if (match === 'none') return { episode: current, notify: false };
  const notify = rank(match) > rank(current.level);
  return {
    episode: {
      level: notify ? match : current.level,
      startedAt: current.startedAt ?? nowSec,
      lastMatchAt: Math.max(current.lastMatchAt ?? nowSec, nowSec),
    },
    notify,
  };
}

/**
 * Another device of ours showed this notification: count it as shown here.
 * A record from before the current episode belongs to an earlier one.
 */
export function applyNotified(episode: Episode, record: NotifiedPayload): Episode {
  const at = Math.floor(record.seq / 1000);
  if (episode.startedAt !== null && at < episode.startedAt) return episode;
  return stepEpisode(episode, record.level, at).episode;
}
