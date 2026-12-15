import { getEventHash } from 'nostr-tools/pure';

import { isCellToken, parentToken } from './cells';
import {
  CARD_LIFETIME_SEC,
  CLOCK_SKEW_SEC,
  NearbyKind,
  PROTOCOL_VERSION,
  RUMOR_BLOCK,
  RUMOR_SIZE,
  S2_LEVEL,
} from './constants';
import {
  type Area, cutArea, isLevel, type Level, type MatchLevel, rank,
} from './levels';

export interface CardPayload extends Area {
  v: number;
  /** Milliseconds; strictly increases across all of the sender's devices. */
  seq: number;
  /** Unix seconds; past it the card matches nothing. */
  valid_until: number;
  /**
   * Self copies only: Unix seconds of the last round that sent every friend a
   * card, so our devices agree when the next one is due.
   */
  refreshed_at?: number;
}

/** Self only: the same settings on every device of the account. */
export interface SettingsPayload {
  v: number;
  seq: number;
  enabled: boolean;
  default_level: Level;
  /** Per-friend overrides, keyed by æternity address. */
  levels: Record<string, Level>;
}

/** Self only: a notification one device showed, so the others stay quiet. */
export interface NotifiedPayload {
  v: number;
  seq: number;
  friend: string;
  card_seq: number;
  level: Exclude<MatchLevel, 'none'>;
}

/** NIP-59 rumor: an unsigned event with its id. */
export interface Rumor {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
}

export type Parsed<T> =
  { ok: true; value: T } | { ok: false; reason: 'invalid' | 'unsupported' | 'expired' };

const ADDRESS = /^ak_[1-9A-HJ-NP-Za-km-z]{30,60}$/;
const COUNTRY = /^[A-Z]{2}$/;
const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/**
 * Serialises `body` plus a `pad` field sized so the rumor's JSON is exactly
 * `size(length without padding)` bytes, which hides the level from the relay.
 */
function paddedRumor(
  kind: number,
  body: Record<string, unknown>,
  pubkey: string,
  createdAt: number,
  size: (unpadded: number) => number,
): Rumor {
  const build = (pad: string): Rumor => {
    const rumor = {
      id: '0'.repeat(64),
      pubkey,
      created_at: createdAt,
      kind,
      tags: [],
      content: JSON.stringify({ ...body, pad }),
    };
    return { ...rumor, id: getEventHash(rumor) };
  };
  const unpadded = utf8Length(JSON.stringify(build('')));
  const target = size(unpadded);
  if (target < unpadded) throw new Error(`rumor needs ${unpadded} bytes, limit ${target}`);
  return build('0'.repeat(target - unpadded));
}

type Json = Record<string, unknown>;

/** Common checks; returns the object or why it is rejected. */
function versioned(content: string, nowSec: number): Json | 'invalid' | 'unsupported' {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return 'invalid';
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return 'invalid';
  const { v, seq } = json as Json;
  if (Number.isSafeInteger(v) && (v as number) > PROTOCOL_VERSION) return 'unsupported';
  if (v !== PROTOCOL_VERSION) return 'invalid';
  if (!Number.isSafeInteger(seq) || (seq as number) <= 0) return 'invalid';
  if ((seq as number) > (nowSec + CLOCK_SKEW_SEC) * 1000) return 'invalid';
  return json as Json;
}

/**
 * Accepts a card only when it holds exactly the fields of its level: a card
 * carrying finer cells than its level is a bug or an attack, never data.
 */
export function parseCard(content: string, nowSec: number): Parsed<CardPayload> {
  const json = versioned(content, nowSec);
  if (typeof json === 'string') return { ok: false, reason: json };
  const {
    seq, valid_until: validUntil, level, country, city, neighborhood, refreshed_at: refreshedAt,
  } = json;
  if (
    !Number.isSafeInteger(validUntil)
    || (validUntil as number) <= 0
    || (validUntil as number) > nowSec + CARD_LIFETIME_SEC + CLOCK_SKEW_SEC
    || !isLevel(level)
    || (refreshedAt !== undefined
      && (!Number.isSafeInteger(refreshedAt)
        || (refreshedAt as number) <= 0
        || (refreshedAt as number) > Math.floor((seq as number) / 1000)))
  ) {
    return { ok: false, reason: 'invalid' };
  }
  const has = (min: Level) => rank(level) >= rank(min);
  const valid = (has('country')
    ? typeof country === 'string' && COUNTRY.test(country)
    : country === undefined)
    && (has('city') ? isCellToken(city, S2_LEVEL.city) : city === undefined)
    && (has('neighborhood')
      ? isCellToken(neighborhood, S2_LEVEL.neighborhood)
        && parentToken(neighborhood, S2_LEVEL.city) === city
      : neighborhood === undefined);
  if (!valid) return { ok: false, reason: 'invalid' };
  if ((validUntil as number) <= nowSec) return { ok: false, reason: 'expired' };
  const card: CardPayload = {
    v: PROTOCOL_VERSION,
    seq: seq as number,
    valid_until: validUntil as number,
    level,
  };
  if (has('country')) card.country = country as string;
  if (has('city')) card.city = city as string;
  if (has('neighborhood')) card.neighborhood = neighborhood as string;
  if (refreshedAt !== undefined) card.refreshed_at = refreshedAt as number;
  return { ok: true, value: card };
}

export function parseSettings(content: string, nowSec: number): Parsed<SettingsPayload> {
  const json = versioned(content, nowSec);
  if (typeof json === 'string') return { ok: false, reason: json };
  const {
    seq, enabled, default_level: defaultLevel, levels,
  } = json;
  const overrides = typeof levels === 'object' && levels !== null && !Array.isArray(levels)
    ? Object.entries(levels as Json)
    : null;
  if (
    typeof enabled !== 'boolean'
    || !isLevel(defaultLevel)
    || overrides === null
    || !overrides.every(([address, level]) => ADDRESS.test(address) && isLevel(level))
  ) {
    return { ok: false, reason: 'invalid' };
  }
  return {
    ok: true,
    value: {
      v: PROTOCOL_VERSION,
      seq: seq as number,
      enabled,
      default_level: defaultLevel,
      levels: Object.fromEntries(overrides) as Record<string, Level>,
    },
  };
}

export function parseNotified(content: string, nowSec: number): Parsed<NotifiedPayload> {
  const json = versioned(content, nowSec);
  if (typeof json === 'string') return { ok: false, reason: json };
  const {
    seq, friend, card_seq: cardSeq, level,
  } = json;
  if (
    typeof friend !== 'string'
    || !ADDRESS.test(friend)
    || !Number.isSafeInteger(cardSeq)
    || (cardSeq as number) <= 0
    || !isLevel(level)
    || level === 'off'
  ) {
    return { ok: false, reason: 'invalid' };
  }
  return {
    ok: true,
    value: {
      v: PROTOCOL_VERSION, seq: seq as number, friend, card_seq: cardSeq as number, level,
    },
  };
}

/** Throws on a card receivers would reject, so a bug can't publish one. */
export function cardRumor(card: CardPayload, sender: string, createdAt: number): Rumor {
  const area = cutArea(card, card.level);
  const body = {
    v: PROTOCOL_VERSION,
    seq: card.seq,
    valid_until: card.valid_until,
    level: area.level,
    country: area.country,
    city: area.city,
    neighborhood: area.neighborhood,
    refreshed_at: card.refreshed_at,
  };
  const rumor = paddedRumor(NearbyKind.Card, body, sender, createdAt, () => RUMOR_SIZE);
  if (!parseCard(rumor.content, Math.floor(card.seq / 1000)).ok) throw new Error('invalid card');
  return rumor;
}

export function notifiedRumor(record: NotifiedPayload, sender: string, createdAt: number): Rumor {
  const body = {
    v: PROTOCOL_VERSION,
    seq: record.seq,
    friend: record.friend,
    card_seq: record.card_seq,
    level: record.level,
  };
  return paddedRumor(NearbyKind.Notified, body, sender, createdAt, () => RUMOR_SIZE);
}

export function settingsRumor(settings: SettingsPayload, sender: string, createdAt: number): Rumor {
  const levels = Object.fromEntries(
    Object.entries(settings.levels).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  const body = {
    v: PROTOCOL_VERSION,
    seq: settings.seq,
    enabled: settings.enabled,
    default_level: settings.default_level,
    levels,
  };
  return paddedRumor(
    NearbyKind.Settings,
    body,
    sender,
    createdAt,
    (unpadded) => Math.max(RUMOR_SIZE, Math.ceil(unpadded / RUMOR_BLOCK) * RUMOR_BLOCK),
  );
}
