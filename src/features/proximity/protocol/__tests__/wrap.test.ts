// @vitest-environment node
import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { describe, expect, it } from 'vitest';

import { NostrIdentityLockedError } from '@/features/chat/identity/revocable-identity';

import { NearbyKind, WRAP_LIFETIME_SEC, WRAP_TIME_JITTER_SEC } from '../constants';
import { cutArea, LEVELS } from '../levels';
import {
  type Message,
  openMessage,
  type Outgoing,
  sealMessage,
  wrapCard,
  wrapMessage,
  wrapSealed,
  wrapSettings,
} from '../messages';
import { type CardPayload, cardRumor, settingsRumor } from '../payloads';
import {
  giftWrap, type NearbyIdentity, seal, unwrap, wrapSeal,
} from '../wrap';
import {
  alice, BERLIN, bob, carol, clone, FRIENDS, mallory, NOW,
} from './fixtures';

const card = (area = BERLIN): CardPayload => ({
  v: 1,
  seq: NOW * 1000,
  valid_until: NOW + 12 * 3600,
  ...area,
});

const settings = {
  v: 1,
  seq: NOW * 1000,
  enabled: true,
  default_level: 'city' as const,
  levels: {},
};

/** A signed outer event carrying any content, for wraps no client would make. */
const outer = (tags: string[][], content: string, kind: number = NearbyKind.GiftWrap) => (
  finalizeEvent({
    kind, created_at: NOW, tags, content,
  }, generateSecretKey())
);

describe('gift wraps', () => {
  it('hides the sender and the send time from the relay', async () => {
    const wrap = await wrapCard(card(), alice.identity, bob.pub, NOW);
    expect(wrap.kind).toBe(NearbyKind.GiftWrap);
    expect(wrap.pubkey).not.toBe(alice.pub);
    // The expiration counts from the backdated time, so it doesn't give the send time away.
    expect(wrap.tags).toEqual([
      ['p', bob.pub],
      ['expiration', String(wrap.created_at + WRAP_LIFETIME_SEC)],
    ]);
    expect(wrap.created_at).toBeLessThanOrEqual(NOW);
    expect(wrap.created_at).toBeGreaterThanOrEqual(NOW - WRAP_TIME_JITTER_SEC);
    expect((await wrapCard(card(), alice.identity, bob.pub, NOW)).pubkey).not.toBe(wrap.pubkey);
  });

  it('gives every level the same ciphertext size', async () => {
    const wraps = await Promise.all(LEVELS.map(
      (level) => wrapCard(card(cutArea(BERLIN, level)), alice.identity, bob.pub, NOW),
    ));
    expect(new Set(wraps.map((wrap) => wrap.content.length)).size).toBe(1);
  });

  it('opens a card for its recipient, with the seal signer as sender', async () => {
    const wrap = await wrapCard(card(), alice.identity, bob.pub, NOW);
    expect(await openMessage(wrap, bob.identity, NOW)).toEqual({
      ok: true,
      value: { type: 'card', sender: alice.pub, card: card() },
    });
  });

  it('opens self copies of cards and settings', async () => {
    const self = await wrapCard(card(), alice.identity, alice.pub, NOW);
    expect(await openMessage(self, alice.identity, NOW)).toMatchObject({
      ok: true,
      value: { type: 'card', sender: alice.pub },
    });
    const sync = await wrapSettings(settings, alice.identity, NOW);
    expect(await openMessage(sync, alice.identity, NOW)).toEqual({
      ok: true,
      value: { type: 'settings', settings },
    });
  });

  it('refuses a wrap for someone else', async () => {
    const wrap = await wrapCard(card(), alice.identity, carol.pub, NOW);
    expect(await unwrap(wrap, bob.identity)).toEqual({ ok: false, reason: 'not-for-me' });
  });

  it('refuses a wrap that names a second recipient', async () => {
    const sealed = await seal(cardRumor(card(), alice.pub, NOW), alice.identity, bob.pub, NOW);
    const ephemeral = generateSecretKey();
    const wrap = finalizeEvent({
      kind: NearbyKind.GiftWrap,
      created_at: NOW,
      tags: [['p', bob.pub], ['p', carol.pub]],
      content: encrypt(JSON.stringify(sealed), getConversationKey(ephemeral, bob.pub)),
    }, ephemeral);
    expect(await unwrap(wrap, bob.identity)).toEqual({ ok: false, reason: 'not-for-me' });
  });

  it('refuses a wrap whose content was changed', async () => {
    const wrap = clone(await wrapCard(card(), alice.identity, bob.pub, NOW));
    wrap.content = wrap.content.slice(0, -4) + (wrap.content.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(await unwrap(wrap, bob.identity)).toEqual({ ok: false, reason: 'bad-wrap' });
  });

  it('refuses a signed event of another kind', async () => {
    const wrap = outer([['p', bob.pub]], 'hello', 1);
    expect(await unwrap(wrap, bob.identity)).toEqual({ ok: false, reason: 'bad-wrap' });
  });

  it('refuses a signed wrap whose content does not decrypt', async () => {
    const wrap = outer([['p', bob.pub]], 'not a nip44 payload');
    expect(await unwrap(wrap, bob.identity)).toEqual({ ok: false, reason: 'bad-seal' });
  });

  it('refuses a seal whose signature does not verify', async () => {
    const rumor = cardRumor(card(), alice.pub, NOW);
    const sealed = clone(await seal(rumor, alice.identity, bob.pub, NOW));
    sealed.sig = (sealed.sig[0] === '0' ? '1' : '0') + sealed.sig.slice(1);
    const wrap = wrapSeal(sealed, bob.pub, NOW + 3600, NOW);
    expect(await unwrap(wrap, bob.identity)).toEqual({ ok: false, reason: 'bad-seal' });
  });

  it('refuses a rumor that claims an author other than the seal signer', async () => {
    const forged = cardRumor(card(), alice.pub, NOW);
    const sealed = await seal(forged, mallory.identity, bob.pub, NOW);
    const wrap = wrapSeal(sealed, bob.pub, NOW + 3600, NOW);
    expect(await unwrap(wrap, bob.identity)).toEqual({ ok: false, reason: 'impersonation' });
  });

  it('accepts settings only from our own key', async () => {
    const rumor = settingsRumor(settings, alice.pub, NOW);
    const wrap = await giftWrap(rumor, alice.identity, bob.pub, NOW + 3600, NOW);
    expect(await openMessage(wrap, bob.identity, NOW)).toEqual({ ok: false, reason: 'not-self' });
  });

  it('leaves a wrap unopened, not bad, when the session locks', async () => {
    const wrap = await wrapCard(card(), alice.identity, bob.pub, NOW);
    const locking: NearbyIdentity = {
      ...bob.identity,
      nip44Decrypt: async () => { throw new NostrIdentityLockedError(); },
    };
    await expect(unwrap(wrap, locking)).rejects.toBeInstanceOf(NostrIdentityLockedError);
  });
});

describe('wrapping a planned message', () => {
  const plannedSettings = {
    v: 1,
    seq: NOW * 1000,
    enabled: true,
    default_level: 'city' as const,
    levels: { [FRIENDS[1]]: 'off' as const },
  };
  const record = {
    v: 1,
    seq: NOW * 1000,
    friend: FRIENDS[1],
    card_seq: NOW * 1000 - 1,
    level: 'city' as const,
  };
  const cases: {
    name: string;
    message: Outgoing;
    to: typeof alice;
    opened: Message;
  }[] = [
    {
      name: 'a card',
      message: { type: 'card', recipient: bob.pub, card: card() },
      to: bob,
      opened: { type: 'card', sender: alice.pub, card: card() },
    },
    {
      name: 'a self copy',
      message: {
        type: 'card',
        recipient: alice.pub,
        card: { ...card(), refreshed_at: NOW - 3600 },
      },
      to: alice,
      opened: {
        type: 'card',
        sender: alice.pub,
        card: { ...card(), refreshed_at: NOW - 3600 },
      },
    },
    {
      name: 'settings',
      message: { type: 'settings', settings: plannedSettings },
      to: alice,
      opened: { type: 'settings', settings: plannedSettings },
    },
    {
      name: 'a notified record',
      message: { type: 'notified', record },
      to: alice,
      opened: { type: 'notified', record },
    },
  ];

  // One expiry for every kind, so it doesn't tell the relay what a wrap holds.
  it.each(cases)('wraps $name for its recipient, expiring like every wrap', async (row) => {
    const wrap = await wrapMessage(row.message, alice.identity, NOW);
    expect(wrap.tags).toEqual([
      ['p', row.to.pub],
      ['expiration', String(wrap.created_at + WRAP_LIFETIME_SEC)],
    ]);
    expect(await openMessage(wrap, row.to.identity, NOW)).toEqual({ ok: true, value: row.opened });
  });

  it('wraps a sealed message again, dated later, with the first expiration', async () => {
    const sealed = await sealMessage(
      { type: 'card', recipient: bob.pub, card: card() },
      alice.identity,
      NOW,
    );
    const first = wrapSealed(sealed, NOW);
    const later = NOW + 5 * 3600;
    const expiration = Number(first.tags[1][1]);
    const again = wrapSealed(sealed, later, {}, expiration);
    expect(again.id).not.toBe(first.id);
    expect(again.created_at).toBeGreaterThanOrEqual(later - WRAP_TIME_JITTER_SEC);
    expect(again.tags).toEqual(first.tags);
    expect(await openMessage(again, bob.identity, later))
      .toEqual(await openMessage(first, bob.identity, later));
  });
});
