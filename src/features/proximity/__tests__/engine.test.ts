// @vitest-environment node
/**
 * Self-contained: only the engine, the protocol and the fixtures, so the web
 * app can run the same cases against its copy of the engine.
 */
import { describe, expect, it } from 'vitest';

import {
  evaluate,
  type Friend,
  type Incoming,
  INITIAL_STATE,
  ingest,
  mayHoldOurCards,
  type NearbyState,
  planGone,
  planNewFriends,
  planNotified,
  planRound,
  planSettings,
  planSettingsRefresh,
} from '../engine';
import {
  type Area,
  cardRumor,
  cutArea,
  type Level,
  LEVELS,
  levelFor,
  notifiedRumor,
  type Opened,
  openMessage,
  type Outgoing,
  parseCard,
  parseNotified,
  parseSettings,
  rank,
  type SettingsPayload,
  settingsRumor,
  wrapMessage,
} from '../protocol';
import {
  alice,
  BERLIN,
  BERLIN_FAR,
  bob,
  carol,
  FRIENDS,
  MUNICH,
  NOW,
  PARIS,
} from '../protocol/__tests__/fixtures';
import vectors from '../protocol/__tests__/vectors.v1.json';

const HOUR = 3600;
const MS = NOW * 1000;
const at = (offsetSec: number) => MS + offsetSec * 1000;

const ALICE: Friend = { address: FRIENDS[0], pubkey: alice.pub };
const BOB: Friend = { address: FRIENDS[1], pubkey: bob.pub };
const CAROL: Friend = { address: FRIENDS[2], pubkey: carol.pub };

/** Who each message goes to: a card to its recipient, anything else back to the sender. */
const recipients = (messages: readonly Outgoing[], from: Friend) => messages.map((message) => (message.type === 'card' ? message.recipient : from.pubkey));

const rumorOf = (message: Outgoing, sender: string, nowSec: number) => {
  switch (message.type) {
    case 'card':
      return cardRumor(message.card, sender, nowSec);
    case 'settings':
      return settingsRumor(message.settings, sender, nowSec);
    default:
      return notifiedRumor(message.record, sender, nowSec);
  }
};

function parse(content: string, type: Outgoing['type'], sender: string, nowSec: number): Opened {
  if (type === 'card') {
    const parsed = parseCard(content, nowSec);
    return parsed.ok === true ? { ok: true, value: { type, sender, card: parsed.value } } : parsed;
  }
  if (type === 'settings') {
    const parsed = parseSettings(content, nowSec);
    return parsed.ok === true ? { ok: true, value: { type, settings: parsed.value } } : parsed;
  }
  const parsed = parseNotified(content, nowSec);
  return parsed.ok === true ? { ok: true, value: { type, record: parsed.value } } : parsed;
}

/**
 * What `to` reads once the service wraps `message` with `from`'s key and opens
 * it: the same rumor and parser, without the encryption, which the protocol
 * tests cover. The rumor refuses a card receivers would reject, and a message
 * for someone else doesn't open, as with a real wrap.
 */
function deliver(message: Outgoing, from: Friend, to: Friend, nowMs: number): Incoming {
  const nowSec = Math.floor(nowMs / 1000);
  const recipient = message.type === 'card' ? message.recipient : from.pubkey;
  const rumor = rumorOf(message, from.pubkey, nowSec);
  if (recipient !== to.pubkey) return { id: rumor.id, opened: { ok: false, reason: 'not-for-me' } };
  return { id: rumor.id, opened: parse(rumor.content, message.type, from.pubkey, nowSec) };
}

const delivered = (from: Friend, to: Friend, nowMs: number, messages: readonly Outgoing[]) => (
  messages.map((message) => deliver(message, from, to, nowMs))
);

/** What `to` reads, or the test fails. */
function open(message: Outgoing, from: Friend, to: Friend, nowMs: number) {
  const { opened } = deliver(message, from, to, nowMs);
  if (opened.ok === false) throw new Error(`could not open: ${opened.reason}`);
  return opened.value;
}

const settingsFor = (defaultLevel: Level, levels: Record<string, Level> = {}) => ({
  enabled: true,
  default_level: defaultLevel,
  levels,
});

function enabled(who = ALICE, defaultLevel: Level = 'neighborhood', levels = {}): NearbyState {
  const friends = [who === ALICE ? BOB : ALICE];
  return planSettings(INITIAL_STATE, settingsFor(defaultLevel, levels), friends, MS).state;
}

const byPubkey = (...people: Friend[]) => new Map(people.map((p) => [p.pubkey, p.address]));

describe('sending a round', () => {
  it('sends nothing until the feature is on', () => {
    const step = planRound(INITIAL_STATE, BERLIN, [BOB], ALICE.pubkey, MS);
    expect(step.messages).toEqual([]);
    expect(step.state).toBe(INITIAL_STATE);
  });

  it('sends a full self copy and each friend their level', () => {
    const state = enabled(ALICE, 'city', { [CAROL.address]: 'country' });
    const step = planRound(state, BERLIN, [BOB, CAROL], ALICE.pubkey, at(1));
    expect(recipients(step.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey, CAROL.pubkey]);
    const [self, toBob, toCarol] = step.messages.map(
      (message, i) => open(message, ALICE, [ALICE, BOB, CAROL][i], at(1)),
    );
    expect(self).toMatchObject({ type: 'card', card: { ...BERLIN, refreshed_at: NOW + 1 } });
    expect(toBob).toMatchObject({ type: 'card', card: cutArea(BERLIN, 'city') });
    expect(toCarol).toMatchObject({ type: 'card', card: cutArea(BERLIN, 'country') });
    if (toBob.type !== 'card') throw new Error('card expected');
    expect(toBob.card.neighborhood).toBeUndefined();
    // Only our own devices learn when the last full refresh was.
    expect(toBob.card.refreshed_at).toBeUndefined();
    expect(toBob.card.valid_until).toBe(NOW + 1 + 12 * HOUR);
    expect(step.state.own).toEqual({
      area: BERLIN, at: NOW + 1, seq: at(1), refreshedAt: NOW + 1,
    });
    expect(step.state.highestSeq).toBe(at(1));
  });

  it('skips friends set to off', () => {
    const state = enabled(ALICE, 'city', { [BOB.address]: 'off' });
    const step = planRound(state, BERLIN, [BOB], ALICE.pubkey, at(1));
    expect(recipients(step.messages, ALICE)).toEqual([ALICE.pubkey]);
  });

  it('holds an unchanged area until it needs a refresh', () => {
    const first = planRound(enabled(), BERLIN, [BOB], ALICE.pubkey, at(1)).state;
    expect(planRound(first, BERLIN, [BOB], ALICE.pubkey, at(HOUR)).messages).toEqual([]);
    expect(planRound(first, BERLIN, [BOB], ALICE.pubkey, at(6 * HOUR + 1)).messages).toHaveLength(
      2,
    );
    expect(planRound(first, MUNICH, [BOB], ALICE.pubkey, at(60)).messages).toHaveLength(2);
  });

  it('sends a friend no card while what they see stays the same', () => {
    const friends = [BOB, CAROL];
    const state = enabled(ALICE, 'city', { [CAROL.address]: 'country' });
    const first = planRound(state, BERLIN, friends, ALICE.pubkey, at(1));
    // Another neighborhood in the same city: Bob sees the city, Carol the country.
    const across = planRound(first.state, BERLIN_FAR, friends, ALICE.pubkey, at(HOUR));
    expect(recipients(across.messages, ALICE)).toEqual([ALICE.pubkey]);
    expect(across.state.own).toMatchObject({ area: BERLIN_FAR, refreshedAt: NOW + 1 });
    const munich = planRound(across.state, MUNICH, friends, ALICE.pubkey, at(2 * HOUR));
    expect(recipients(munich.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey]);
  });

  it('sends every friend a card six hours after the last full refresh, moving or not', () => {
    const friends = [BOB, CAROL];
    const state = enabled(ALICE, 'city', { [CAROL.address]: 'country' });
    const first = planRound(state, BERLIN, friends, ALICE.pubkey, at(1));
    const moved = planRound(first.state, BERLIN_FAR, friends, ALICE.pubkey, at(3 * HOUR));
    // The round at three hours sent only the self copy, so it set no new refresh time.
    expect(
      planRound(moved.state, BERLIN_FAR, friends, ALICE.pubkey, at(6 * HOUR)).messages,
    ).toEqual([]);
    const refresh = planRound(moved.state, BERLIN_FAR, friends, ALICE.pubkey, at(6 * HOUR + 1));
    expect(recipients(refresh.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey, CAROL.pubkey]);
    expect(refresh.state.own?.refreshedAt).toBe(NOW + 6 * HOUR + 1);
  });

  it('agrees with our other devices on when the next full refresh is due', () => {
    const phone = planRound(enabled(ALICE, 'city'), BERLIN, [BOB], ALICE.pubkey, at(1));
    const tablet = ingest(
      enabled(ALICE, 'city'),
      delivered(ALICE, ALICE, at(2), [phone.messages[0]]),
      ALICE.pubkey,
      byPubkey(BOB),
    ).state;
    expect(tablet.own?.refreshedAt).toBe(NOW + 1);
    const moved = planRound(tablet, BERLIN_FAR, [BOB], ALICE.pubkey, at(HOUR));
    expect(recipients(moved.messages, ALICE)).toEqual([ALICE.pubkey]);
    const due = planRound(moved.state, BERLIN_FAR, [BOB], ALICE.pubkey, at(6 * HOUR + 1));
    expect(recipients(due.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey]);
  });

  it('takes a self copy without a refresh time as a full refresh', () => {
    const copy: Outgoing = {
      type: 'card',
      recipient: ALICE.pubkey,
      card: {
        v: 1, seq: at(1), valid_until: NOW + 1 + 12 * HOUR, ...BERLIN,
      },
    };
    const { state } = ingest(
      INITIAL_STATE,
      delivered(ALICE, ALICE, at(2), [copy]),
      ALICE.pubkey,
      byPubkey(),
    );
    expect(state.own?.refreshedAt).toBe(NOW + 1);
  });

  it('never reuses a seq, even when the clock goes back', () => {
    const first = planRound(enabled(), BERLIN, [], ALICE.pubkey, at(10)).state;
    const second = planRound(first, MUNICH, [], ALICE.pubkey, at(5)).state;
    expect(second.highestSeq).toBe(at(10) + 1);
  });
});

describe('the published round vectors', () => {
  // The engine itself, not only the protocol rules the vectors are built from.
  it.each(vectors.round)('$name', (v) => {
    const own = v.newest && {
      area: v.newest.area as Area,
      at: v.newest.at,
      seq: v.newest.at * 1000,
      refreshedAt: v.newest.refreshed_at,
    };
    const state: NearbyState = {
      ...INITIAL_STATE,
      settings: v.settings as SettingsPayload,
      own,
      highestSeq: own?.seq ?? 0,
    };
    const friends = v.friends.map((address, i) => ({ address, pubkey: String(i).repeat(64) }));
    const step = planRound(state, v.current as Area, friends, ALICE.pubkey, v.now * 1000);
    const [self, ...cards] = step.messages;
    expect(self).toMatchObject({
      recipient: ALICE.pubkey,
      card: { refreshed_at: v.full_refresh ? v.now : v.newest?.refreshed_at },
    });
    expect(cards.map((message) => {
      if (message.type !== 'card') throw new Error('card expected');
      const {
        level, country, city, neighborhood,
      } = message.card;
      return {
        friend: friends.find((friend) => friend.pubkey === message.recipient)?.address,
        area: cutArea({
          level, country, city, neighborhood,
        }, level),
      };
    })).toEqual(v.cards);
  });
});

describe('receiving', () => {
  const aliceRound = (area = BERLIN, nowMs = at(1), state = enabled(ALICE, 'city')) => planRound(state, area, [BOB], ALICE.pubkey, nowMs);

  it('keeps the newest card from a friend', () => {
    const older = aliceRound(BERLIN, at(1));
    const newer = aliceRound(MUNICH, at(2), older.state);
    const { state } = ingest(
      enabled(BOB),
      delivered(ALICE, BOB, at(3), [newer.messages[1], older.messages[1]]),
      BOB.pubkey,
      byPubkey(ALICE),
    );
    expect(state.cards[ALICE.pubkey]).toMatchObject({ seq: at(2), city: MUNICH.city });
  });

  it('ignores cards from keys that are not verified friends, but asks to retry them', () => {
    const [card] = delivered(ALICE, BOB, at(3), [aliceRound().messages[1]]);
    const result = ingest(enabled(BOB), [card], BOB.pubkey, byPubkey(CAROL));
    expect(result.state.cards).toEqual({});
    expect(result.rejected).toEqual({ 'not-friend': 1 });
    expect(result.strangers).toEqual({ [card.id]: ALICE.pubkey });
  });

  it('counts what did not open, by reason', () => {
    const round = planRound(enabled(ALICE, 'city'), BERLIN, [BOB, CAROL], ALICE.pubkey, at(1));
    const result = ingest(
      enabled(BOB),
      [
        deliver(round.messages[2], ALICE, BOB, at(3)),
        deliver(round.messages[1], ALICE, BOB, at(12 * HOUR + 2)),
      ],
      BOB.pubkey,
      byPubkey(ALICE),
    );
    expect(result.rejected).toEqual({ 'not-for-me': 1, expired: 1 });
    expect(result.state.cards).toEqual({});
  });

  it('adopts self copies from our other devices', () => {
    const phone = planRound(enabled(), BERLIN, [BOB], ALICE.pubkey, at(1));
    const settings = planSettings(INITIAL_STATE, settingsFor('city'), [], MS).messages[0];
    const { state: tablet } = ingest(
      INITIAL_STATE,
      delivered(ALICE, ALICE, at(2), [phone.messages[0], settings]),
      ALICE.pubkey,
      byPubkey(BOB),
    );
    expect(tablet.own).toEqual({
      area: BERLIN, at: NOW + 1, seq: at(1), refreshedAt: NOW + 1,
    });
    expect(tablet.settings).toMatchObject({ default_level: 'city', enabled: true });
    expect(tablet.highestSeq).toBe(at(1));
    // The tablet's next seq follows the phone's, so receivers order them correctly.
    expect(planRound(tablet, MUNICH, [], ALICE.pubkey, at(1)).state.highestSeq).toBe(at(1) + 1);
  });

  it('keeps the newest self copy whatever order the copies arrive in', () => {
    const first = planRound(enabled(), BERLIN, [], ALICE.pubkey, at(1));
    const second = planRound(first.state, MUNICH, [], ALICE.pubkey, at(2));
    const { state } = ingest(
      INITIAL_STATE,
      delivered(ALICE, ALICE, at(3), [second.messages[0], first.messages[0]]),
      ALICE.pubkey,
      byPubkey(),
    );
    expect(state.own).toEqual({
      area: MUNICH, at: NOW + 2, seq: at(2), refreshedAt: NOW + 1,
    });
  });

  it('keeps the newest settings whatever order they arrive in', () => {
    const older = planSettings(INITIAL_STATE, settingsFor('city'), [], at(1));
    const newer = planSettings(older.state, settingsFor('country'), [], at(2));
    const { state } = ingest(
      INITIAL_STATE,
      delivered(ALICE, ALICE, at(3), [newer.messages[0], older.messages[0]]),
      ALICE.pubkey,
      byPubkey(),
    );
    expect(state.settings).toMatchObject({ default_level: 'country', seq: at(2) });
  });

  it('converges on all restrictions when devices edit in the same millisecond', async () => {
    const changes = [
      settingsFor('neighborhood', { [BOB.address]: 'country' }),
      settingsFor('city', { [CAROL.address]: 'off' }),
      { ...settingsFor('neighborhood'), enabled: false },
    ];
    const incoming = await Promise.all(changes.map(async (change) => {
      const message = planSettings(INITIAL_STATE, change, [], MS).messages[0];
      const wrap = await wrapMessage(message, alice.identity, NOW);
      return { id: wrap.id, opened: await openMessage(wrap, alice.identity, NOW) };
    }));
    const receive = (state: NearbyState, batch: Incoming[]) => (
      ingest(state, batch, ALICE.pubkey, byPubkey()).state
    );
    const first = receive(INITIAL_STATE, incoming.slice(0, 2));
    expect(first.settings).toEqual({
      v: 1,
      seq: MS,
      enabled: true,
      default_level: 'city',
      levels: { [BOB.address]: 'country', [CAROL.address]: 'off' },
    });
    const phone = receive(first, incoming);
    const tablet = receive(INITIAL_STATE, [...incoming].reverse());
    expect(phone.settings).toEqual({ ...first.settings, enabled: false });
    expect(tablet).toEqual(phone);
    const newer = planSettings(tablet, settingsFor('country'), [], MS);
    const resumed = receive(phone, delivered(ALICE, ALICE, MS, newer.messages));
    expect(resumed.settings).toMatchObject({ enabled: true, seq: MS + 1 });
  });

  it('prefers a coarser card and then a withdrawal over any area at the same seq', () => {
    const fine = aliceRound().messages[1];
    const coarse = aliceRound(BERLIN, at(1), enabled(ALICE, 'country')).messages[1];
    const withdrawal = planSettings(
      enabled(ALICE),
      { ...settingsFor('country'), enabled: false },
      [BOB],
      at(1),
    ).messages[1];
    const read = (...messages: Outgoing[]) => {
      const batch = delivered(ALICE, BOB, at(2), messages);
      return ingest(INITIAL_STATE, batch, BOB.pubkey, byPubkey(ALICE)).state.cards[ALICE.pubkey];
    };
    expect(read(fine, coarse)).toMatchObject({ level: 'country', seq: at(1) });
    expect(read(coarse, fine)).toEqual(read(fine, coarse));
    expect(read(fine, coarse, withdrawal)).toMatchObject({ level: 'off', seq: at(1) });
    expect(read(withdrawal, fine, coarse)).toEqual(read(coarse, withdrawal, fine));
  });

  it('breaks ties between areas consistently for self copies and recipients', () => {
    const rounds = [BERLIN, PARIS].map((area) => aliceRound(area));
    const read = (recipient: Friend, index: number, batch: typeof rounds) => ingest(
      INITIAL_STATE,
      delivered(
        ALICE,
        recipient,
        at(2),
        batch.map((round) => round.messages[index]),
      ),
      recipient.pubkey,
      byPubkey(ALICE),
    ).state;
    const reversed = [...rounds].reverse();
    expect(read(ALICE, 0, rounds).own).toEqual(read(ALICE, 0, reversed).own);
    expect(read(BOB, 1, rounds).cards).toEqual(read(BOB, 1, reversed).cards);
  });

  it('notifies once per episode, then again only for a finer match', () => {
    const bobState = planRound(enabled(BOB), BERLIN_FAR, [ALICE], BOB.pubkey, at(1)).state;
    const cityCard = aliceRound(BERLIN, at(2), enabled(ALICE, 'neighborhood'));
    const fed = ingest(
      bobState,
      delivered(ALICE, BOB, at(3), [cityCard.messages[1]]),
      BOB.pubkey,
      byPubkey(ALICE),
    ).state;
    const first = evaluate(fed, [ALICE], at(3));
    expect(first.notices).toEqual([{ friend: ALICE, level: 'city', cardSeq: at(2) }]);
    expect(evaluate(first.state, [ALICE], at(600)).notices).toEqual([]);

    const closer = planRound(cityCard.state, BERLIN_FAR, [BOB], ALICE.pubkey, at(700));
    const fed2 = ingest(
      first.state,
      delivered(ALICE, BOB, at(701), [closer.messages[1]]),
      BOB.pubkey,
      byPubkey(ALICE),
    ).state;
    expect(evaluate(fed2, [ALICE], at(701)).notices).toMatchObject([{ level: 'neighborhood' }]);
  });

  it('stays quiet for what another of our devices already announced', () => {
    const bobPhone = planRound(enabled(BOB), BERLIN_FAR, [ALICE], BOB.pubkey, at(1)).state;
    const card = aliceRound(BERLIN, at(2)).messages[1];
    const phone = evaluate(
      ingest(bobPhone, delivered(ALICE, BOB, at(3), [card]), BOB.pubkey, byPubkey(ALICE)).state,
      [ALICE],
      at(3),
    );
    const told = planNotified(phone.state, phone.notices, at(3));
    expect(recipients(told.messages, BOB)).toEqual([BOB.pubkey]);

    const ownCopy = planRound(enabled(BOB), BERLIN_FAR, [], BOB.pubkey, at(1)).messages[0];
    const settings = planSettings(INITIAL_STATE, settingsFor('city'), [], MS).messages[0];
    const tablet = ingest(
      INITIAL_STATE,
      [
        deliver(ownCopy, BOB, BOB, at(4)),
        deliver(card, ALICE, BOB, at(4)),
        ...delivered(BOB, BOB, at(4), told.messages),
        deliver(settings, BOB, BOB, at(4)),
      ],
      BOB.pubkey,
      byPubkey(ALICE),
    ).state;
    expect(evaluate(tablet, [ALICE], at(4)).notices).toEqual([]);
  });

  it('matches a friend no finer than the level we share with them', () => {
    const card = aliceRound(BERLIN, at(2), enabled(ALICE, 'neighborhood')).messages[1];
    const bobSharing = (levels: Record<string, Level>) => {
      const own = planRound(enabled(BOB, 'neighborhood', levels), BERLIN, [], BOB.pubkey, at(1));
      return ingest(own.state, delivered(ALICE, BOB, at(3), [card]), BOB.pubkey, byPubkey(ALICE))
        .state;
    };
    expect(evaluate(bobSharing({}), [ALICE], at(3)).notices).toMatchObject([
      { level: 'neighborhood' },
    ]);
    expect(evaluate(bobSharing({ [ALICE.address]: 'country' }), [ALICE], at(3)).notices).toEqual([
      { friend: ALICE, level: 'country', cardSeq: at(2) },
    ]);
    expect(evaluate(bobSharing({ [ALICE.address]: 'off' }), [ALICE], at(3)).notices).toEqual([]);
  });

  it('keeps the card and episode of a friend it may not match for now, and resumes quietly', () => {
    const bobState = planRound(enabled(BOB), BERLIN_FAR, [ALICE], BOB.pubkey, at(1)).state;
    const card = aliceRound(BERLIN, at(2), enabled(ALICE, 'neighborhood')).messages[1];
    const fed = ingest(bobState, delivered(ALICE, BOB, at(3), [card]), BOB.pubkey, byPubkey(ALICE));
    const first = evaluate(fed.state, [ALICE], at(3));
    expect(first.notices).toMatchObject([{ level: 'city' }]);

    const lapsed = evaluate(first.state, [ALICE], at(HOUR), () => false);
    expect(lapsed.notices).toEqual([]);
    expect(lapsed.state.cards[ALICE.pubkey]).toEqual(first.state.cards[ALICE.pubkey]);
    expect(lapsed.state.episodes[ALICE.address]).toEqual(first.state.episodes[ALICE.address]);
    expect(evaluate(lapsed.state, [ALICE], at(2 * HOUR)).notices).toEqual([]);
  });

  it('matches nothing while the feature is off', () => {
    const bobState = planRound(enabled(BOB), BERLIN_FAR, [], BOB.pubkey, at(1)).state;
    const off = planSettings(bobState, { ...settingsFor('city'), enabled: false }, [], at(2)).state;
    const fed = ingest(
      off,
      delivered(ALICE, BOB, at(3), [aliceRound().messages[1]]),
      BOB.pubkey,
      byPubkey(ALICE),
    ).state;
    expect(evaluate(fed, [ALICE], at(3)).notices).toEqual([]);
  });

  it('forgets expired cards and people who are no longer friends', () => {
    const fed = ingest(
      enabled(BOB),
      delivered(ALICE, BOB, at(3), [aliceRound().messages[1]]),
      BOB.pubkey,
      byPubkey(ALICE),
    ).state;
    expect(Object.keys(evaluate(fed, [], at(3)).state.cards)).toEqual([]);
    expect(Object.keys(evaluate(fed, [ALICE], at(12 * HOUR + 2)).state.cards)).toEqual([]);
    expect(Object.keys(evaluate(fed, [ALICE], at(4)).state.cards)).toEqual([ALICE.pubkey]);
  });
});

describe('settings', () => {
  it('sends an off card to friends it switched off', () => {
    const shared = planRound(
      enabled(ALICE, 'city'),
      BERLIN,
      [BOB, CAROL],
      ALICE.pubkey,
      at(1),
    ).state;
    const step = planSettings(
      shared,
      settingsFor('city', { [BOB.address]: 'off' }),
      [BOB, CAROL],
      at(60),
    );
    // Carol's level didn't change, so she keeps the card she has.
    expect(recipients(step.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey]);
    expect(open(step.messages[0], ALICE, ALICE, at(60))).toMatchObject({
      type: 'settings',
      settings: { seq: at(60), levels: { [BOB.address]: 'off' } },
    });
    expect(open(step.messages[1], ALICE, BOB, at(60))).toMatchObject({ card: { level: 'off' } });

    const bobState = planRound(enabled(BOB), BERLIN_FAR, [], BOB.pubkey, at(1)).state;
    const round = planRound(enabled(ALICE, 'city'), BERLIN, [BOB], ALICE.pubkey, at(1));
    const before = ingest(
      bobState,
      delivered(ALICE, BOB, at(2), [round.messages[1]]),
      BOB.pubkey,
      byPubkey(ALICE),
    ).state;
    const after = ingest(
      before,
      delivered(ALICE, BOB, at(61), [step.messages[1]]),
      BOB.pubkey,
      byPubkey(ALICE),
    ).state;
    expect(after.cards[ALICE.pubkey]).toMatchObject({ level: 'off' });
    expect(evaluate(after, [ALICE], at(61)).notices).toEqual([]);
  });

  it('re-cuts the current area for a coarser level at once', () => {
    const shared = planRound(
      enabled(ALICE, 'neighborhood'),
      BERLIN,
      [BOB],
      ALICE.pubkey,
      at(1),
    ).state;
    const step = planSettings(shared, settingsFor('country'), [BOB], at(60));
    expect(open(step.messages[1], ALICE, BOB, at(60))).toMatchObject({
      card: { level: 'country', country: 'DE', valid_until: NOW + 1 + 12 * HOUR },
    });
  });

  it('sends only the settings when there is no recent area', () => {
    const stale = planRound(enabled(), BERLIN, [], ALICE.pubkey, at(1)).state;
    const step = planSettings(stale, settingsFor('city'), [BOB], at(12 * HOUR + 1));
    expect(recipients(step.messages, ALICE)).toEqual([ALICE.pubkey]);
  });

  it('sends the settings again, unchanged, a day after this device last did', () => {
    const state = enabled();
    expect(planSettingsRefresh(state, at(24 * HOUR - 1)).messages).toEqual([]);
    const refreshed = planSettingsRefresh(state, at(24 * HOUR));
    // The same seq: a copy that arrives late can't undo a newer change.
    expect(refreshed.messages).toEqual([{ type: 'settings', settings: state.settings }]);
    expect(refreshed.state).toEqual({ ...state, settingsSentAt: NOW + 24 * HOUR });
    expect(planSettingsRefresh(refreshed.state, at(48 * HOUR - 1)).messages).toEqual([]);
  });

  it('sends settings from another device again a day after they were made', () => {
    const made = planSettings(INITIAL_STATE, settingsFor('city'), [], at(1));
    const { state } = ingest(
      INITIAL_STATE,
      delivered(ALICE, ALICE, at(HOUR), made.messages),
      ALICE.pubkey,
      byPubkey(),
    );
    expect(state.settingsSentAt).toBeNull();
    expect(planSettingsRefresh(state, at(24 * HOUR)).messages).toEqual([]);
    expect(planSettingsRefresh(state, at(24 * HOUR + 1)).messages).toHaveLength(1);
  });

  it('sends a card only to friends whose level changed', () => {
    const friends = [BOB, CAROL];
    const shared = planRound(enabled(ALICE, 'city'), BERLIN, friends, ALICE.pubkey, at(1)).state;
    const step = planSettings(
      shared,
      settingsFor('city', { [CAROL.address]: 'country' }),
      friends,
      at(60),
    );
    expect(recipients(step.messages, ALICE)).toEqual([ALICE.pubkey, CAROL.pubkey]);
    expect(open(step.messages[1], ALICE, CAROL, at(60))).toMatchObject({
      card: { level: 'country', country: 'DE' },
    });
  });

  it('sends everyone a card when sharing turns on', () => {
    const friends = [BOB, CAROL];
    const shared = planRound(enabled(ALICE, 'city'), BERLIN, friends, ALICE.pubkey, at(1)).state;
    const offSettings = { ...settingsFor('city'), enabled: false };
    const off = planSettings(shared, offSettings, friends, at(30));
    const on = planSettings(off.state, settingsFor('city'), friends, at(60));
    expect(recipients(on.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey, CAROL.pubkey]);
  });

  it('sends an area only to friends it may share with, and an off card to anyone', () => {
    const friends = [BOB, CAROL];
    const shared = planRound(enabled(ALICE, 'city'), BERLIN, friends, ALICE.pubkey, at(1)).state;
    const notCarol = (friend: Friend) => friend.address !== CAROL.address;
    const coarser = planSettings(shared, settingsFor('country'), friends, at(60), notCarol);
    expect(recipients(coarser.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey]);
    const off = planSettings(
      shared,
      { ...settingsFor('city'), enabled: false },
      friends,
      at(60),
      notCarol,
    );
    expect(recipients(off.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey, CAROL.pubkey]);
  });
});

describe('a friend found while settings change', () => {
  it('gets a card even when their level is unchanged', () => {
    const shared = planRound(enabled(ALICE, 'city'), BERLIN, [BOB], ALICE.pubkey, at(1)).state;
    const step = planSettings(
      shared,
      settingsFor('city', { [BOB.address]: 'country' }),
      [BOB, CAROL],
      at(60),
      undefined,
      [CAROL],
    );
    expect(recipients(step.messages, ALICE)).toEqual([ALICE.pubkey, BOB.pubkey, CAROL.pubkey]);
    expect(open(step.messages[2], ALICE, CAROL, at(60))).toMatchObject({
      card: { level: 'city', city: BERLIN.city },
    });
  });
});

describe('a seq ahead of the clock', () => {
  // Another of our devices ran ahead, or this one did and was set back since.
  const ahead = (seconds: number) => ({ ...enabled(ALICE, 'city'), highestSeq: at(seconds) });

  it('still sends rounds, settings and off cards that hold at their seq', () => {
    const round = planRound(ahead(13 * HOUR), BERLIN, [BOB], ALICE.pubkey, MS);
    const off = planSettings(round.state, { ...settingsFor('city'), enabled: false }, [BOB], MS);
    const gone = planGone(round.state, [BOB], MS);
    const messages = [...round.messages, ...off.messages, ...gone.messages];
    expect(messages).toHaveLength(5);
    messages.forEach((message) => {
      expect(() => rumorOf(message, ALICE.pubkey, NOW)).not.toThrow();
    });
  });

  it('sends no card for an area that has run out at the seq', () => {
    const shared = planRound(enabled(ALICE, 'city'), BERLIN, [BOB], ALICE.pubkey, at(1)).state;
    // The area is 11 h 45 min old by the clock, but the seq is half an hour ahead of it.
    const later = { ...shared, highestSeq: at(12 * HOUR + 30 * 60) };
    expect(planNewFriends(later, [CAROL], at(11 * HOUR + 45 * 60)).messages).toEqual([]);
  });
});

describe('friends who come and go', () => {
  const shared = () => planRound(enabled(ALICE, 'city'), BERLIN, [BOB], ALICE.pubkey, at(1)).state;
  const switchedOff = () => planSettings(shared(), { ...settingsFor('city'), enabled: false }, [], at(30)).state;

  it('knows friends may hold a card of ours for one card lifetime after the last round', () => {
    expect(mayHoldOurCards(INITIAL_STATE, NOW)).toBe(false);
    expect(mayHoldOurCards(shared(), NOW + 12 * HOUR)).toBe(true);
    expect(mayHoldOurCards(shared(), NOW + 1 + 12 * HOUR)).toBe(false);
  });

  it('sends an off card to a friend who left, while they may still hold a card', () => {
    const step = planGone(shared(), [BOB], at(60));
    expect(recipients(step.messages, ALICE)).toEqual([BOB.pubkey]);
    expect(open(step.messages[0], ALICE, BOB, at(60))).toMatchObject({ card: { level: 'off' } });
    expect(step.state.highestSeq).toBeGreaterThan(shared().highestSeq);
    expect(planGone(shared(), [BOB], at(13 * HOUR)).messages).toEqual([]);
  });

  it('while off, sends a new friend an off card instead of an area', () => {
    // Another device may have shared with them before this one knew them.
    const step = planNewFriends(switchedOff(), [CAROL], at(60));
    expect(recipients(step.messages, ALICE)).toEqual([CAROL.pubkey]);
    expect(open(step.messages[0], ALICE, CAROL, at(60))).toMatchObject({ card: { level: 'off' } });
    expect(planNewFriends(switchedOff(), [CAROL], at(13 * HOUR)).messages).toEqual([]);
  });
});

describe('areas never leave in more detail than allowed', () => {
  /** Fails unless each card is within its friend's level and holds nothing finer than its own. */
  let checked = 0;
  const checkCards = (
    messages: readonly Outgoing[],
    settings: SettingsPayload,
  ) => messages.forEach((message) => {
    if (message.type !== 'card' || message.recipient === ALICE.pubkey) return;
    const friend = [BOB, CAROL].find((f) => f.pubkey === message.recipient);
    expect(friend).toBeDefined();
    const {
      level, country, city, neighborhood,
    } = message.card;
    expect(rank(level)).toBeLessThanOrEqual(rank(levelFor(settings, friend!.address)));
    const area = {
      level, country, city, neighborhood,
    };
    expect(area).toEqual(cutArea(area, level));
    checked += 1;
  });

  const AREAS = [BERLIN, cutArea(MUNICH, 'city'), cutArea(PARIS, 'country')];
  const CASES = [true, false].flatMap((on) => LEVELS.flatMap((defaultLevel) => (
    [null, ...LEVELS].flatMap((bobLevel) => AREAS.map((area) => ({
      on, defaultLevel, bobLevel, area,
    })))
  )));

  it('for every setting, area and planner', () => {
    CASES.forEach(({
      on, defaultLevel, bobLevel, area,
    }) => {
      const update = {
        enabled: on,
        default_level: defaultLevel,
        levels: bobLevel ? { [BOB.address]: bobLevel } : {},
      };
      const friends = [BOB, CAROL];
      const before = planRound(enabled(ALICE), area, friends, ALICE.pubkey, at(1)).state;
      const changed = planSettings(before, update, friends, at(2), () => true, [CAROL]);
      const settings = changed.state.settings!;
      checkCards(changed.messages, settings);
      checkCards(planRound(changed.state, MUNICH, friends, ALICE.pubkey, at(3)).messages, settings);
      checkCards(
        planRound(changed.state, area, friends, ALICE.pubkey, at(7 * HOUR)).messages,
        settings,
      );
      checkCards(planNewFriends(changed.state, friends, at(4)).messages, settings);
    });
    expect(checked).toBeGreaterThan(CASES.length);
  });

  // Through a real wrap and open, as the service sends it and Bob's phone reads it.
  it.each(['country', 'city', 'neighborhood'] as const)('level %s', async (level) => {
    const step = planRound(enabled(ALICE, level), PARIS, [BOB], ALICE.pubkey, at(1));
    const wrap = await wrapMessage(step.messages[1], alice.identity, NOW + 1);
    expect(await openMessage(wrap, bob.identity, NOW + 1)).toEqual({
      ok: true,
      value: {
        type: 'card',
        sender: ALICE.pubkey,
        card: {
          v: 1, seq: at(1), valid_until: NOW + 1 + 12 * HOUR, ...cutArea(PARIS, level),
        },
      },
    });
  });
});
