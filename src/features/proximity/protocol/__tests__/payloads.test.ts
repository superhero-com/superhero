// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { getEventHash } from 'nostr-tools/pure';
import { RUMOR_SIZE } from '../constants';
import { cutArea, LEVELS } from '../levels';
import {
  type CardPayload,
  cardRumor,
  notifiedRumor,
  parseCard,
  parseNotified,
  parseSettings,
  settingsRumor,
} from '../payloads';
import {
  ACROSS_EDGE, alice, BERLIN, FRIENDS, NOW,
} from './fixtures';

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const card = (area = BERLIN, extra: Partial<CardPayload> = {}): CardPayload => ({
  v: 1,
  seq: NOW * 1000,
  valid_until: NOW + 12 * 3600,
  ...area,
  ...extra,
});

describe('payloads', () => {
  it('pads every card to the same size, so the relay cannot tell levels apart', () => {
    LEVELS.forEach((level) => {
      const rumor = cardRumor(card(cutArea(BERLIN, level)), alice.pub, NOW);
      expect(bytes(rumor)).toBe(RUMOR_SIZE);
      expect(rumor.id).toBe(getEventHash(rumor));
      expect(parseCard(rumor.content, NOW)).toEqual({
        ok: true,
        value: card(cutArea(BERLIN, level)),
      });
    });
  });

  it('pads a self copy to the same size, with the time of the last full refresh', () => {
    const self = card(BERLIN, { refreshed_at: NOW - 3600 });
    const rumor = cardRumor(self, alice.pub, NOW);
    expect(bytes(rumor)).toBe(RUMOR_SIZE);
    expect(parseCard(rumor.content, NOW)).toEqual({ ok: true, value: self });
    const invalid = (refreshedAt: unknown) => (
      parseCard(JSON.stringify({ ...card(), refreshed_at: refreshedAt }), NOW)
    );
    // Never after the copy's own seq.
    expect(invalid(NOW + 1)).toEqual({ ok: false, reason: 'invalid' });
    expect(invalid(0)).toEqual({ ok: false, reason: 'invalid' });
    expect(invalid(String(NOW))).toEqual({ ok: false, reason: 'invalid' });
  });

  it('drops cells finer than the card level instead of sending them', () => {
    const rumor = cardRumor(card(BERLIN, { level: 'city' }), alice.pub, NOW);
    expect(JSON.parse(rumor.content)).not.toHaveProperty('neighborhood');
  });

  it('refuses to encode a card receivers would reject', () => {
    expect(() => cardRumor(card({ level: 'city', country: 'DE' }), alice.pub, NOW)).toThrow(
      'invalid card',
    );
    expect(() => cardRumor(card(BERLIN, { valid_until: NOW * 1000 }), alice.pub, NOW)).toThrow(
      'invalid card',
    );
  });

  it('rejects cards whose fields do not match their level', () => {
    const text = (body: object) => JSON.stringify({ ...card(), pad: '', ...body });
    expect(parseCard(text({ neighborhood: ACROSS_EDGE.neighborhood }), NOW)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(parseCard(text({ level: 'country' }), NOW)).toEqual({ ok: false, reason: 'invalid' });
    expect(parseCard(text({ v: 2 }), NOW)).toEqual({ ok: false, reason: 'unsupported' });
    expect(parseCard(text({}), NOW + 12 * 3600)).toEqual({ ok: false, reason: 'expired' });
    expect(parseCard(text({ seq: (NOW + 3601) * 1000 }), NOW)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('pads settings to whole blocks and keeps overrides in a stable order', () => {
    const levels = Object.fromEntries([...FRIENDS].reverse().map((f) => [f, 'city' as const]));
    const settings = {
      v: 1,
      seq: NOW * 1000,
      enabled: true,
      default_level: 'country' as const,
      levels,
    };
    const rumor = settingsRumor(settings, alice.pub, NOW);
    expect(bytes(rumor) % RUMOR_SIZE).toBe(0);
    expect(bytes(rumor)).toBeGreaterThan(RUMOR_SIZE);
    expect(Object.keys(JSON.parse(rumor.content).levels)).toEqual([...FRIENDS].sort());
    expect(parseSettings(rumor.content, NOW)).toEqual({ ok: true, value: settings });
  });

  it('round-trips notified records and rejects an off level', () => {
    const record = {
      v: 1,
      seq: NOW * 1000,
      friend: FRIENDS[0],
      card_seq: NOW * 1000 - 1,
      level: 'city' as const,
    };
    const rumor = notifiedRumor(record, alice.pub, NOW);
    expect(bytes(rumor)).toBe(RUMOR_SIZE);
    expect(parseNotified(rumor.content, NOW)).toEqual({ ok: true, value: record });
    const off = JSON.stringify({ ...record, level: 'off' });
    expect(parseNotified(off, NOW)).toEqual({ ok: false, reason: 'invalid' });
  });
});
