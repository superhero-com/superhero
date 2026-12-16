import type { NostrEvent } from 'nostr-tools/pure';

import { NearbyKind } from './constants';
import {
  type CardPayload,
  cardRumor,
  type NotifiedPayload,
  notifiedRumor,
  type Parsed,
  parseCard,
  parseNotified,
  parseSettings,
  type Rumor,
  type SettingsPayload,
  settingsRumor,
} from './payloads';
import {
  type NearbyIdentity,
  seal,
  type SealOptions,
  type UnwrapFailure,
  unwrap,
  type WrapOptions,
  wrapSeal,
} from './wrap';

export type Message =
  | { type: 'card'; sender: string; card: CardPayload }
  | { type: 'settings'; settings: SettingsPayload }
  | { type: 'notified'; record: NotifiedPayload };

export type OpenFailure =
  UnwrapFailure | 'unknown-kind' | 'not-self' | 'invalid' | 'unsupported' | 'expired';

export type Opened = { ok: true; value: Message } | { ok: false; reason: OpenFailure };

/**
 * A message to send, before it is wrapped: a card goes to `recipient`, which is
 * our own key for the self copy; settings and notified records go only to us.
 */
export type Outgoing =
  | { type: 'card'; recipient: string; card: CardPayload }
  | { type: 'settings'; settings: SettingsPayload }
  | { type: 'notified'; record: NotifiedPayload };

/** A message sealed for its recipient, before the outer wrap. */
export interface Sealed {
  seal: NostrEvent;
  recipient: string;
}

/** Signs and encrypts a message for its recipient: the inner layers of a gift wrap. */
export async function sealMessage(
  message: Outgoing,
  identity: NearbyIdentity,
  nowSec: number,
  options?: SealOptions,
  me?: string,
): Promise<Sealed> {
  const self = me ?? await identity.getPublicKey();
  const sealFor = async (rumor: Rumor, recipient: string): Promise<Sealed> => ({
    seal: await seal(rumor, identity, recipient, nowSec, options),
    recipient,
  });
  switch (message.type) {
    case 'card':
      return sealFor(cardRumor(message.card, self, nowSec), message.recipient);
    case 'settings':
      return sealFor(settingsRumor(message.settings, self, nowSec), self);
    default:
      return sealFor(notifiedRumor(message.record, self, nowSec), self);
  }
}

/**
 * The outer wrap, under a one-time key. Every wrap expires a fixed time after
 * its backdated `created_at` (see `wrapSeal`); one wrapped again passes the
 * first one's `expiration`, so a message waiting to go out can't live forever.
 */
export function wrapSealed(
  { seal: sealed, recipient }: Sealed,
  nowSec: number,
  options?: Omit<WrapOptions, 'seal'>,
  expiration?: number,
): NostrEvent {
  return wrapSeal(sealed, recipient, expiration, nowSec, options);
}

/** Seals and wraps a message with our identity, whose public key is `me`. */
export async function wrapMessage(
  message: Outgoing,
  identity: NearbyIdentity,
  nowSec: number,
  options?: WrapOptions,
  me?: string,
): Promise<NostrEvent> {
  const sealed = await sealMessage(message, identity, nowSec, options?.seal, me);
  return wrapSealed(sealed, nowSec, options);
}

/** A card for one friend, or the self copy when `recipient` is the sender. */
export const wrapCard = (
  card: CardPayload,
  identity: NearbyIdentity,
  recipient: string,
  nowSec: number,
  options?: WrapOptions,
) => wrapMessage({ type: 'card', recipient, card }, identity, nowSec, options);

export const wrapSettings = (
  settings: SettingsPayload,
  identity: NearbyIdentity,
  nowSec: number,
  options?: WrapOptions,
) => wrapMessage({ type: 'settings', settings }, identity, nowSec, options);

export const wrapNotified = (
  record: NotifiedPayload,
  identity: NearbyIdentity,
  nowSec: number,
  options?: WrapOptions,
) => wrapMessage({ type: 'notified', record }, identity, nowSec, options);

const opened = <T>(parsed: Parsed<T>, value: (payload: T) => Message): Opened => (
  parsed.ok === true ? { ok: true, value: value(parsed.value) } : parsed
);

/**
 * Decrypts and validates one gift wrap for `identity`, whose public key is
 * `me`. Settings and notified records count only from our own key; whether a
 * card's sender is a pinned friend, and whether its seq is new, is the
 * caller's check.
 */
export async function openMessage(
  wrap: NostrEvent,
  identity: NearbyIdentity,
  nowSec: number,
  me?: string,
): Promise<Opened> {
  const self = me ?? await identity.getPublicKey();
  const result = await unwrap(wrap, identity, self);
  // Without strictNullChecks, only a literal comparison narrows the union.
  if (result.ok === false) return result;
  const { sender, rumor } = result;
  const fromSelf = sender === self;
  switch (rumor.kind) {
    case NearbyKind.Card:
      return opened(parseCard(rumor.content, nowSec), (card) => ({ type: 'card', sender, card }));
    case NearbyKind.Settings:
      if (!fromSelf) return { ok: false, reason: 'not-self' };
      return opened(parseSettings(rumor.content, nowSec), (settings) => ({
        type: 'settings',
        settings,
      }));
    case NearbyKind.Notified:
      if (!fromSelf) return { ok: false, reason: 'not-self' };
      return opened(parseNotified(rumor.content, nowSec), (record) => ({
        type: 'notified',
        record,
      }));
    default:
      return { ok: false, reason: 'unknown-kind' };
  }
}
