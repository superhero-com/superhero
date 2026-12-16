// @vitest-environment node
import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { type EventTemplate, finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { NostrIdentityLockedError } from '@/features/chat/identity/revocable-identity';

import type { Notice } from '../engine';
import type { VerifiedFriend } from '../friends';
import {
  type CardPayload,
  cardRumor,
  giftWrap,
  NearbyKind,
  seal,
  settingsRumor,
  wrapCard,
  wrapSeal,
} from '../protocol';
import {
  BERLIN, BERLIN_FAR, FRIENDS, mallory, MUNICH, NOW,
} from '../protocol/__tests__/fixtures';
import {
  FRIENDS_LOAD_TIMEOUT_MS,
  FRIENDS_LOOKUP_MAX_AGE_MS,
  type KeyValueStore,
  NearbyClosed,
  type NearbyDeps,
  NearbyService,
} from '../service';
import { SettingsTooLarge } from '../settings';
import { NEARBY_STORE_PREFIX } from '../store';
import {
  ALICE,
  BOB,
  CAROL,
  type FakeLocks,
  fakeChannels,
  fakeLocks,
  keysOf,
  MemoryRelay,
  memoryStore,
  open,
  recipientOf,
  verified,
  type Person,
} from './helpers';

const HOUR_MS = 3600 * 1000;
const ON = { enabled: true, default_level: 'city' as const, levels: {} };
const OFF = { ...ON, enabled: false };

/** An inbox whose fetch waits until `release()`, e.g. a sync stuck on a slow relay. */
function gatedInbox(relay: MemoryRelay, who: Person, setupReads = 1) {
  const inbox = relay.inboxFor(who.keys.pubkey);
  let reads = 0;
  let release = () => undefined as void;
  let enter = () => undefined as void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  /** Resolves once a fetch is waiting at the gate. */
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  return {
    release,
    entered,
    inbox: {
      ...inbox,
      fetch: async (since?: number) => {
        if (reads++ < setupReads) return inbox.fetch(since);
        enter();
        await gate;
        return inbox.fetch(since);
      },
    },
  };
}

/** Who each wrap since `before` reached, and what it held: a card's level, else its type. */
function received(relay: MemoryRelay, before: number, who: Person, nowSec: number) {
  return Promise.all(relay.wraps
    .slice(before)
    .filter((wrap) => recipientOf(wrap) === who.keys.pubkey)
    .map(async (wrap) => {
      const message = await open(wrap, who.keys, nowSec);
      return message.type === 'card' ? message.card.level : message.type;
    }));
}

/** What survives the tab: the stored rows, copied into a store no running call shares. */
function restarted(store: { data: Map<string, string> }) {
  const copy = memoryStore();
  store.data.forEach((value, key) => copy.data.set(key, value));
  return copy;
}

const settle = () => new Promise((resolve) => {
  setTimeout(resolve, 0);
});

function device(
  relay: MemoryRelay,
  who: Person,
  friends: VerifiedFriend[],
  clock: { now: number },
  overrides: Partial<NearbyDeps> = {},
) {
  const notices: Notice[] = [];
  const store = memoryStore();
  let loads = 0;
  const service = new NearbyService({
    keys: who.keys,
    inbox: relay.inboxFor(who.keys.pubkey),
    store,
    loadFriends: async () => {
      loads += 1;
      return friends;
    },
    notify: (notice) => {
      notices.push(notice);
    },
    now: () => clock.now,
    pause: async () => undefined,
    ...overrides,
  });
  return {
    service, notices, store, loads: () => loads,
  };
}

const LOCKS = [
  // Each store is a device: calls queue by store.
  { name: 'without Web Locks', sharedLocks: false },
  // Every device here shares one browser's locks: calls queue by account, across stores.
  { name: 'with Web Locks', sharedLocks: true },
];

describe.each(LOCKS)('NearbyService $name', ({ sharedLocks }) => {
  let relay: MemoryRelay;
  const clock = { now: NOW * 1000 };
  beforeEach(() => {
    relay = new MemoryRelay();
    clock.now = NOW * 1000;
    vi.stubGlobal('navigator', sharedLocks ? { locks: fakeLocks() } : {});
    if (sharedLocks) vi.stubGlobal('BroadcastChannel', fakeChannels());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('tells two friends they are in the same city, once', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    const bob = device(relay, BOB, [verified(ALICE)], clock);
    await alice.service.updateSettings(ON);
    await bob.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    clock.now += 1000;
    expect(await bob.service.reportArea(BERLIN_FAR)).toEqual([]);

    const synced = await bob.service.sync();
    // The round shares its millisecond with the settings, so its seq is one higher.
    expect(synced.notices).toEqual([
      { friend: verified(ALICE), level: 'city', cardSeq: NOW * 1000 + 1 },
    ]);
    expect(bob.notices).toHaveLength(1);
    expect((await alice.service.sync()).notices).toMatchObject([{ level: 'city' }]);

    clock.now += 60_000;
    expect((await bob.service.sync()).notices).toEqual([]);
    expect(bob.notices).toHaveLength(1);
  });

  it('notifies a match once, however many services read the same store', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    const bob = device(relay, BOB, [verified(ALICE)], clock);
    const other = device(relay, BOB, [verified(ALICE)], clock, { store: bob.store });
    await alice.service.updateSettings(ON);
    await bob.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    await bob.service.reportArea(BERLIN_FAR);

    clock.now += 1000;
    expect((await other.service.sync()).notices).toMatchObject([{ level: 'city' }]);
    clock.now += 60_000;
    expect((await bob.service.sync()).notices).toEqual([]);
    expect([...bob.notices, ...other.notices]).toHaveLength(1);
  });

  it('saves a match before showing it, so a tab closed meanwhile never shows it twice', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    const store = memoryStore();
    const killed = { data: new Map<string, string>(), published: -1 };
    const bob = device(relay, BOB, [verified(ALICE)], clock, {
      store,
      notify: () => {
        killed.data = new Map(store.data);
        killed.published = relay.wraps.length;
      },
    });
    await bob.service.updateSettings(ON);
    await bob.service.reportArea(BERLIN_FAR);
    clock.now += 1000;
    await bob.service.sync();
    expect(killed.published).toBeGreaterThan(0);

    // The tab closes while the notice shows: nothing it did after that happened.
    relay.wraps.splice(killed.published);
    const again = device(relay, BOB, [verified(ALICE)], clock, { store: restarted(killed) });
    clock.now += 60_000;
    expect((await again.service.sync()).notices).toEqual([]);
    expect(again.notices).toEqual([]);
  });

  it('opens each wrap once, but retries cards from friends not verified yet', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    const friends: VerifiedFriend[] = [];
    const bob = device(relay, BOB, friends, clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    await bob.service.updateSettings(ON);
    await bob.service.reportArea(BERLIN_FAR);

    const first = await bob.service.sync();
    expect(first.rejected).toEqual({ 'not-friend': 1 });
    clock.now += 60_000;
    expect((await bob.service.sync()).fetched).toBe(0);

    clock.now += 31 * 60_000;
    friends.push(verified(ALICE));
    const second = await bob.service.sync();
    expect(second.fetched).toBe(1);
    expect(second.notices).toMatchObject([{ level: 'city' }]);
    // Only the record of that notification, sent to ourselves, is new.
    expect((await bob.service.sync()).fetched).toBe(1);
    expect((await bob.service.sync()).fetched).toBe(0);
  });

  it('opens wraps from strangers once, however often it syncs', async () => {
    const carol = device(relay, CAROL, [verified(BOB)], clock);
    const bob = device(relay, BOB, [], clock);
    await carol.service.updateSettings(ON);
    await carol.service.reportArea(BERLIN);
    expect((await bob.service.sync()).rejected).toEqual({ 'not-friend': 1 });
    clock.now += 31 * 60_000;
    expect(await bob.service.sync()).toMatchObject({ fetched: 0, rejected: {} });
  });

  it('reads a friend through an inbox others filled with junk', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    const bob = device(relay, BOB, [verified(ALICE)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    await bob.service.updateSettings(ON);
    await bob.service.reportArea(BERLIN_FAR);

    const to = BOB.keys.pubkey;
    const area: CardPayload = {
      v: 1, seq: NOW * 1000, valid_until: NOW + 12 * 3600, ...BERLIN,
    };
    const signed = (event: Omit<EventTemplate, 'created_at'>, key = generateSecretKey()) => (
      finalizeEvent({ ...event, created_at: NOW }, key)
    );
    const ephemeral = generateSecretKey();
    const sealed = await seal(cardRumor(area, mallory.pub, NOW), mallory.identity, to, NOW);
    const forged = await seal(cardRumor(area, ALICE.keys.pubkey, NOW), mallory.identity, to, NOW);
    const settings = {
      ...ON, v: 1, seq: NOW * 1000, default_level: 'country' as const,
    };
    relay.wraps.push(
      // A card from someone who isn't a friend.
      await wrapCard(area, mallory.identity, to, NOW),
      // An event of another kind, and a wrap that holds no seal.
      signed({ kind: 1, tags: [['p', to]], content: 'hello' }),
      signed({ kind: NearbyKind.GiftWrap, tags: [['p', to]], content: 'not nip44' }),
      // A wrap that names a second recipient.
      signed({
        kind: NearbyKind.GiftWrap,
        tags: [['p', to], ['p', CAROL.keys.pubkey]],
        content: encrypt(JSON.stringify(sealed), getConversationKey(ephemeral, to)),
      }, ephemeral),
      // A friend's card sealed by someone else, and settings only we may send ourselves.
      wrapSeal(forged, to, undefined, NOW),
      await giftWrap(
        settingsRumor(settings, ALICE.keys.pubkey, NOW),
        ALICE.keys.identity,
        to,
        undefined,
        NOW,
      ),
    );

    clock.now += 1000;
    const synced = await bob.service.sync();
    expect(synced.notices).toMatchObject([{ level: 'city' }]);
    expect(synced.rejected).toEqual({
      'not-friend': 1,
      'bad-wrap': 1,
      'bad-seal': 1,
      'not-for-me': 1,
      impersonation: 1,
      'not-self': 1,
    });
    expect((await bob.service.snapshot()).state.settings).toMatchObject({ default_level: 'city' });
    clock.now += 60_000;
    // Only the record of the notification is new.
    expect(await bob.service.sync()).toMatchObject({ fetched: 1, rejected: {} });
  });

  it('keeps a second device quiet and in step', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    const bobPhone = device(relay, BOB, [verified(ALICE)], clock);
    const bobTablet = device(relay, BOB, [verified(ALICE)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    await bobPhone.service.updateSettings(ON);
    await bobPhone.service.reportArea(BERLIN_FAR);
    await bobPhone.service.sync();
    expect(bobPhone.notices).toHaveLength(1);

    clock.now += 5000;
    expect((await bobTablet.service.sync()).notices).toEqual([]);
    const { state } = await bobTablet.service.snapshot();
    expect(state.settings).toMatchObject({ enabled: true, default_level: 'city' });
    expect(state.own?.area).toEqual(BERLIN_FAR);
    expect(state.episodes[ALICE.address]).toMatchObject({ level: 'city' });
  });

  it('keeps the old state when the relay refuses a round, so the next fix retries', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    relay.failPublish = true;
    await expect(alice.service.reportArea(BERLIN)).rejects.toThrow('relay down');
    expect((await alice.service.snapshot()).state.own).toBeNull();

    relay.failPublish = false;
    clock.now += 1000;
    await alice.service.reportArea(BERLIN);
    expect(relay.wraps.filter((w) => recipientOf(w) === BOB.keys.pubkey)).toHaveLength(1);
  });

  it('sends a round again when a friend missed it, rather than taking it as sent', async () => {
    const alice = device(relay, ALICE, [verified(BOB), verified(CAROL)], clock);
    await alice.service.updateSettings(ON);
    relay.silent.add(CAROL.keys.pubkey);
    const before = relay.wraps.length;
    await expect(alice.service.reportArea(BERLIN)).rejects.toThrow('publish timed out');
    // The friends' cards go first, and the self copy only once all of them are out.
    expect(await received(relay, before, ALICE, clock.now / 1000)).toEqual([]);

    relay.silent.clear();
    clock.now += 1000;
    await alice.service.sync();
    await alice.service.reportArea(BERLIN);
    expect(await received(relay, before, CAROL, clock.now / 1000)).toEqual(['city']);
    expect((await alice.service.snapshot()).state.own?.area).toEqual(BERLIN);
  });

  it('publishes each card as soon as it is wrapped, pausing between them', async () => {
    const published: number[] = [];
    const alice = device(relay, ALICE, [verified(BOB), verified(CAROL)], clock, {
      pause: async () => {
        published.push(relay.wraps.length);
      },
    });
    await alice.service.updateSettings(ON);
    const before = relay.wraps.length;
    published.length = 0;
    await alice.service.reportArea(BERLIN);
    const sent = relay.wraps.length - before;
    expect(sent).toBeGreaterThan(1);
    expect(published).toEqual(Array.from({ length: sent }, (__, i) => before + i + 1));
  });

  it('stops wrapping a round once the relay refused a card', async () => {
    let pauses = 0;
    const alice = device(relay, ALICE, [verified(BOB), verified(CAROL)], clock, {
      pause: async () => {
        pauses += 1;
      },
    });
    await alice.service.updateSettings(ON);
    relay.failPublish = true;
    pauses = 0;
    await expect(alice.service.reportArea(BERLIN)).rejects.toThrow('relay down');
    expect(pauses).toBe(1);
  });

  it('still shares, and still switches off, when one friend has a full inbox', async () => {
    const alice = device(relay, ALICE, [verified(BOB), verified(CAROL)], clock);
    relay.full.add(BOB.keys.pubkey);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    expect((await alice.service.snapshot()).state.own?.area).toEqual(BERLIN);
    expect(relay.wraps.map(recipientOf)).toContain(CAROL.keys.pubkey);

    await alice.service.updateSettings(OFF);
    expect((await alice.service.snapshot()).state.settings?.enabled).toBe(false);
  });

  it('switches off at once while the relay is down, and tells friends once it is back', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);

    relay.failPublish = true;
    clock.now += 1000;
    await alice.service.updateSettings(OFF);
    const offline = await alice.service.snapshot();
    expect(offline.state.settings?.enabled).toBe(false);
    expect(offline.pending).toBeGreaterThan(0);
    // The inbox can still be read, but the runner must show the relay as failing.
    await expect(alice.service.sync()).rejects.toThrow('relay down');

    // Back online: a new fix shares nothing, and the next sync sends the 'off'.
    relay.failPublish = false;
    clock.now += 1000;
    const before = relay.wraps.length;
    await alice.service.reportArea(BERLIN_FAR);
    expect(relay.wraps).toHaveLength(before);
    await alice.service.sync();
    expect((await alice.service.snapshot()).pending).toBe(0);

    // Bob opens the screen: friends are looked up even though he never shared.
    const bob = device(relay, BOB, [verified(ALICE)], clock);
    await bob.service.sync({ manual: true });
    const { state } = await bob.service.snapshot();
    expect(state.cards[ALICE.keys.pubkey]).toMatchObject({ level: 'off' });
  });

  it('keeps a change the relay refused for our own inbox, without resending it', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    relay.full.add(ALICE.keys.pubkey);
    await alice.service.updateSettings(ON);
    const snapshot = await alice.service.snapshot();
    expect(snapshot.state.settings?.enabled).toBe(true);
    expect(snapshot.pending).toBe(0);
  });

  it('lets a newer change from another device win over one that went out late', async () => {
    const phone = device(relay, ALICE, [verified(BOB)], clock);
    const tablet = device(relay, ALICE, [verified(BOB)], clock);
    await phone.service.updateSettings(ON);
    await tablet.service.sync();

    relay.failPublish = true;
    clock.now += 1000;
    await phone.service.updateSettings(OFF);
    relay.failPublish = false;
    clock.now += 1000;
    await tablet.service.updateSettings({ ...ON, default_level: 'neighborhood' });

    // The phone's 'off' reaches the relay only now, after the tablet's newer change.
    await phone.service.sync();
    await tablet.service.sync();
    const snapshots = await Promise.all([phone, tablet].map(({ service }) => service.snapshot()));
    snapshots.forEach(({ state }) => {
      expect(state.settings).toMatchObject({ enabled: true, default_level: 'neighborhood' });
    });
  });

  it('switches off even while a friend lookup hangs', async () => {
    let hang = false;
    const alice = device(relay, ALICE, [verified(BOB)], clock, {
      loadFriends: () => (hang
        ? new Promise<never>(() => {})
        : Promise.resolve([verified(BOB)])),
    });
    await alice.service.updateSettings(ON);

    vi.useFakeTimers();
    try {
      hang = true;
      clock.now += HOUR_MS;
      const syncing = alice.service.sync();
      const switching = alice.service.updateSettings(OFF);
      await vi.advanceTimersByTimeAsync(FRIENDS_LOAD_TIMEOUT_MS);
      await syncing;
      await switching;
    } finally {
      vi.useRealTimers();
    }
    expect((await alice.service.snapshot()).state.settings?.enabled).toBe(false);
  });

  it('joins a friend lookup that outlasted its sync, and leaves a hung one behind', async () => {
    const lookups: { resolve(list: VerifiedFriend[]): void; reject(e: Error): void }[] = [];
    let slow = false;
    const alice = device(relay, ALICE, [], clock, {
      loadFriends: () => (slow
        ? new Promise<VerifiedFriend[]>((resolve, reject) => {
          lookups.push({ resolve, reject });
        })
        : Promise.resolve([])),
    });
    await alice.service.updateSettings(ON);
    const stored = () => JSON.parse(
      alice.store.data.get(`${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`) ?? '{}',
    );
    const timedOut = async () => {
      const syncing = alice.service.sync();
      await vi.advanceTimersByTimeAsync(FRIENDS_LOAD_TIMEOUT_MS);
      await syncing;
    };

    vi.useFakeTimers();
    try {
      slow = true;
      clock.now += HOUR_MS;
      const started = clock.now;
      await timedOut();
      expect(lookups).toHaveLength(1);

      // The next sync waits for the same lookup, and keeps what it found.
      clock.now += 60 * 1000;
      const syncing = alice.service.sync();
      await vi.advanceTimersByTimeAsync(1000);
      expect(lookups).toHaveLength(1);
      lookups[0].resolve([verified(BOB)]);
      await syncing;
      expect(Object.keys(stored().friends)).toEqual([BOB.address]);
      expect(stored().friendsAt).toBe(started);

      // One that hangs is joined only for a while.
      clock.now += HOUR_MS;
      await timedOut();
      clock.now += FRIENDS_LOOKUP_MAX_AGE_MS - 1;
      await timedOut();
      expect(lookups).toHaveLength(2);
      clock.now += 1;
      await timedOut();
      expect(lookups).toHaveLength(3);

      // One that failed is tried again at once.
      lookups[2].reject(new Error('node down'));
      clock.now += 1000;
      await timedOut();
      expect(lookups).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops a call still running when closed: it neither saves nor notifies', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);

    const gated = gatedInbox(relay, BOB);
    const bob = device(relay, BOB, [verified(ALICE)], clock, { inbox: gated.inbox });
    await bob.service.updateSettings(ON);
    await bob.service.reportArea(BERLIN_FAR);
    const saved = new Map(bob.store.data);

    // The account changes while the sync waits for the relay.
    const syncing = bob.service.sync();
    await gated.entered;
    bob.service.close();
    gated.release();
    await expect(syncing).rejects.toBeInstanceOf(NearbyClosed);
    expect(bob.notices).toEqual([]);
    expect(bob.store.data).toEqual(saved);
  });

  it('hangs up only once the calls running are done with the relay', async () => {
    const gated = gatedInbox(relay, BOB);
    const disconnect = vi.fn();
    const bob = device(relay, BOB, [verified(ALICE)], clock, {
      inbox: { ...gated.inbox, disconnect },
    });
    await bob.service.updateSettings(ON);
    const syncing = bob.service.sync();
    await gated.entered;
    const hangingUp = bob.service.disconnect();
    await settle();
    expect(disconnect).not.toHaveBeenCalled();

    gated.release();
    await syncing;
    await hangingUp;
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('stops before the state write when the account closes during the outbox write', async () => {
    const memory = memoryStore();
    let blocked: Promise<void> | undefined;
    let started = () => undefined as void;
    const writing = new Promise<void>((resolve) => {
      started = resolve;
    });
    const { service } = device(relay, ALICE, [verified(BOB)], clock, {
      store: {
        ...memory,
        setItem: async (key, value) => {
          if (blocked && key.endsWith(':outbox:settings')) {
            started();
            await blocked;
          }
          await memory.setItem(key, value);
        },
      },
    });
    await service.updateSettings(ON);
    const stateKey = `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`;
    const before = memory.data.get(stateKey);
    let release = () => undefined as void;
    blocked = new Promise<void>((resolve) => {
      release = resolve;
    });

    const reporting = service.updateSettings(OFF);
    await writing;
    service.close();
    release();

    await expect(reporting).rejects.toBeInstanceOf(NearbyClosed);
    expect(memory.data.get(stateKey)).toBe(before);
  });

  it('refreshes the friend list every half hour while sharing, not on every call', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.sync();
    await alice.service.sync();
    expect(alice.loads()).toBe(1);
    clock.now += HOUR_MS / 2;
    await alice.service.sync();
    expect(alice.loads()).toBe(2);
  });

  it('looks nobody up while sharing is off, unless asked to, not even on a first sync', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.sync();
    expect(alice.loads()).toBe(0);
    clock.now += 2 * HOUR_MS;
    await alice.service.sync();
    expect(alice.loads()).toBe(0);
    await alice.service.sync({ manual: true });
    expect(alice.loads()).toBe(1);
  });

  it('looks friends up on a first sync once it learns another device shares', async () => {
    const phone = device(relay, ALICE, [verified(BOB)], clock);
    await phone.service.updateSettings(ON);
    const tablet = device(relay, ALICE, [verified(BOB)], clock);
    await tablet.service.sync();
    expect(tablet.loads()).toBe(1);
    expect(Object.keys((await tablet.service.snapshot()).friends)).toEqual([BOB.address]);
  });

  it('keeps looking friends up for 12 hours after switching off, then stops', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    await alice.service.updateSettings(OFF);
    const loads = alice.loads();
    clock.now += HOUR_MS;
    await alice.service.sync();
    expect(alice.loads()).toBe(loads + 1);
    clock.now += 12 * HOUR_MS;
    await alice.service.sync();
    expect(alice.loads()).toBe(loads + 1);
  });

  it('sends a new friend our current area at once, and only them', async () => {
    const friends = [verified(BOB)];
    const alice = device(relay, ALICE, friends, clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    const before = relay.wraps.length;

    friends.push(verified(CAROL));
    clock.now += HOUR_MS;
    relay.failPublish = true;
    await alice.service.sync();
    relay.failPublish = false;
    await alice.service.sync();
    await alice.service.sync();

    const sent = relay.wraps.slice(before);
    expect(sent.map(recipientOf)).toEqual([CAROL.keys.pubkey]);
    expect(await open(sent[0], CAROL.keys, clock.now / 1000)).toMatchObject({
      card: { level: 'city', city: BERLIN.city, valid_until: NOW + 12 * 3600 },
    });
  });

  it('sends new friends only an off card while sharing is off', async () => {
    const friends = [verified(BOB)];
    const alice = device(relay, ALICE, friends, clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    await alice.service.updateSettings(OFF);
    const before = relay.wraps.length;
    // E.g. an older device of ours still shares with them.
    friends.push(verified(CAROL, clock.now + HOUR_MS));
    clock.now += HOUR_MS;
    await alice.service.sync();
    const sent = relay.wraps.slice(before);
    expect(sent.map(recipientOf)).toEqual([CAROL.keys.pubkey]);
    expect(await open(sent[0], CAROL.keys, clock.now / 1000)).toMatchObject({
      card: { level: 'off' },
    });
  });

  it('sends a friend who left an off card', async () => {
    const friends = [verified(BOB), verified(CAROL)];
    const alice = device(relay, ALICE, friends, clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    const before = relay.wraps.length;
    friends.splice(0, 1);
    clock.now += HOUR_MS;
    await alice.service.sync();
    const sent = relay.wraps.slice(before);
    expect(sent.map(recipientOf)).toEqual([BOB.keys.pubkey]);
    expect(await open(sent[0], BOB.keys, clock.now / 1000)).toMatchObject({
      card: { level: 'off' },
    });
    expect(Object.keys((await alice.service.snapshot()).friends)).toEqual([CAROL.address]);
  });

  it('withdraws the card at a rotated key and shares with the new key', async () => {
    const friends = [verified(BOB)];
    const alice = device(relay, ALICE, friends, clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    const before = relay.wraps.length;
    friends.splice(0, 1, { ...verified(BOB), pubkey: mallory.pub });
    clock.now += HOUR_MS;
    await alice.service.sync();
    const sent = relay.wraps.slice(before);
    expect(sent.map(recipientOf)).toEqual([BOB.keys.pubkey, mallory.pub]);
    expect(await open(sent[0], BOB.keys, clock.now / 1000)).toMatchObject({
      card: { level: 'off' },
    });
    expect(await open(sent[1], keysOf(mallory), clock.now / 1000)).toMatchObject({
      card: { level: 'city' },
    });
  });

  it('stops sharing with a rotated key even when the new key cannot receive its card', async () => {
    const friends = [verified(BOB)];
    const alice = device(relay, ALICE, friends, clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    friends[0] = { ...verified(BOB), pubkey: mallory.pub };
    relay.silent.add(mallory.pub);
    clock.now += HOUR_MS;
    const before = relay.wraps.length;

    await alice.service.sync();
    await alice.service.reportArea(MUNICH);

    const toOldKey = relay.wraps
      .slice(before)
      .filter((wrap) => recipientOf(wrap) === BOB.keys.pubkey);
    expect(toOldKey.length).toBeGreaterThan(0);
    const opened = await Promise.all(toOldKey.map((w) => open(w, BOB.keys, clock.now / 1000)));
    opened.forEach((message) => {
      expect(message).toMatchObject({ card: { level: 'off' } });
    });
  });

  describe('the two days a confirmation counts', () => {
    it('sends rounds only to friends confirmed on-chain within two days', async () => {
      const stale = verified(BOB, clock.now - 49 * HOUR_MS);
      const alice = device(relay, ALICE, [stale, verified(CAROL)], clock);
      await alice.service.updateSettings(ON);
      const before = relay.wraps.length;
      await alice.service.reportArea(BERLIN);
      const sent = relay.wraps.slice(before).map(recipientOf);
      expect(sent).toContain(CAROL.keys.pubkey);
      expect(sent).not.toContain(BOB.keys.pubkey);
    });

    it('sends a settings change no area for a friend confirmed longer ago', async () => {
      const stale = verified(BOB, clock.now - 49 * HOUR_MS);
      const alice = device(relay, ALICE, [stale, verified(CAROL)], clock);
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      const before = relay.wraps.length;
      clock.now += 1000;
      await alice.service.updateSettings({ ...ON, default_level: 'country' });
      const sent = relay.wraps.slice(before).map(recipientOf);
      expect(sent).toContain(CAROL.keys.pubkey);
      expect(sent).not.toContain(BOB.keys.pubkey);
    });

    it('sends a new friend no area while their confirmation is older', async () => {
      const friends = [verified(BOB)];
      const alice = device(relay, ALICE, friends, clock);
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      const before = relay.wraps.length;
      // E.g. a confirmation the lookup reused.
      friends.push(verified(CAROL, clock.now - 49 * HOUR_MS));
      clock.now += HOUR_MS;
      await alice.service.sync();
      expect(relay.wraps.slice(before).map(recipientOf)).not.toContain(CAROL.keys.pubkey);
    });

    it('drops a queued area once the friend it is for was confirmed too long ago', async () => {
      // Not confirmed again since, e.g. while the chain can't be read.
      const bob = verified(BOB, clock.now - 47 * HOUR_MS);
      const alice = device(relay, ALICE, [bob], clock);
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      relay.failPublish = true;
      clock.now += 1000;
      await alice.service.updateSettings({ ...ON, levels: { [BOB.address]: 'country' } });
      expect((await alice.service.snapshot()).pending).toBe(2);

      relay.failPublish = false;
      clock.now += 2 * HOUR_MS;
      const before = relay.wraps.length;
      await alice.service.sync();
      expect(relay.wraps.slice(before).map(recipientOf)).not.toContain(BOB.keys.pubkey);
      expect((await alice.service.snapshot()).pending).toBe(0);
    });

    it('shows no match from a friend whose confirmation is older', async () => {
      const alice = device(relay, ALICE, [verified(BOB)], clock);
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(MUNICH);
      clock.now += 49 * HOUR_MS;
      const bob = device(relay, BOB, [verified(ALICE, clock.now)], clock);
      await bob.service.updateSettings(ON);
      await bob.service.reportArea(BERLIN);

      await alice.service.sync();
      await alice.service.reportArea(BERLIN);

      expect(alice.notices).toEqual([]);
      const snapshot = await alice.service.snapshot();
      expect(snapshot.state.cards[BOB.keys.pubkey]).toBeUndefined();
      expect(snapshot.friends[BOB.address]).toBeDefined();
    });
  });

  it('announces a match once across a lapse in on-chain confirmation', async () => {
    let chainDown = true;
    let confirmedAt = clock.now;
    const alice = device(relay, ALICE, [], clock, {
      loadFriends: async () => [verified(BOB, clock.now)],
    });
    const bob = device(relay, BOB, [], clock, {
      loadFriends: async () => {
        if (!chainDown) confirmedAt = clock.now;
        // As verifyFriends does while the chain can't be read: the last confirmation.
        return [verified(ALICE, confirmedAt)];
      },
    });
    await alice.service.updateSettings(ON);
    await bob.service.updateSettings(ON);
    // Trust lapses at 48 h; the chain is back at 54 h.
    for (let hours = 0; hours <= 60; hours += 6) {
      clock.now = (NOW + hours * 3600) * 1000;
      chainDown = hours < 54;
      await alice.service.reportArea(BERLIN);
      await bob.service.reportArea(BERLIN_FAR);
      await bob.service.sync();
      if (hours === 48) {
        const { state } = await bob.service.snapshot();
        expect(state.cards[ALICE.keys.pubkey]).toBeUndefined();
        expect(state.episodes[ALICE.address]).toMatchObject({ level: 'city' });
      }
    }
    expect(bob.notices).toHaveLength(1);
    expect((await bob.service.snapshot()).state.cards[ALICE.keys.pubkey]).toBeDefined();
  });

  it('reloads the friend list sooner when asked to', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.sync();
    clock.now += 11_000;
    await alice.service.sync();
    expect(alice.loads()).toBe(1);
    await alice.service.sync({ manual: true });
    expect(alice.loads()).toBe(2);
    await alice.service.sync({ manual: true });
    expect(alice.loads()).toBe(2);
  });

  it("plans no friend change while other devices' settings can't be read", async () => {
    let failFetch = false;
    const own = relay.inboxFor(ALICE.keys.pubkey);
    const alice = device(relay, ALICE, [verified(BOB)], clock, {
      inbox: {
        ...own,
        fetch: (since) => (failFetch ? Promise.reject(new Error('relay down')) : own.fetch(since)),
      },
    });
    const syncedAt = () => JSON.parse(
      alice.store.data.get(`${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`) ?? '{}',
    ).syncedAt;
    await alice.service.updateSettings(ON);
    await alice.service.sync();
    const before = syncedAt();
    expect(before).toBe(NOW);

    failFetch = true;
    clock.now += HOUR_MS;
    await expect(alice.service.sync()).rejects.toThrow('relay down');
    expect(alice.loads()).toBe(1);
    expect(syncedAt()).toBe(before);
    const count = relay.wraps.length;
    await alice.service.reportArea(BERLIN);
    expect(relay.wraps).toHaveLength(count);
    failFetch = false;
    await alice.service.sync();
    expect(alice.loads()).toBe(2);
  });

  it('keeps a change the relay refused for now, and sends it later', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    relay.refusal = 'error: Internal error';
    clock.now += 1000;
    await alice.service.updateSettings(OFF);
    expect((await alice.service.snapshot()).pending).toBeGreaterThan(0);
    await expect(alice.service.sync()).rejects.toThrow('Internal error');

    relay.refusal = null;
    await alice.service.sync();
    expect((await alice.service.snapshot()).pending).toBe(0);
  });

  it("keeps sharing while one friend's inbox refuses a queued card for now", async () => {
    const alice = device(relay, ALICE, [verified(BOB), verified(CAROL)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    relay.busy.add(BOB.keys.pubkey);
    clock.now += 1000;
    await alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
    expect((await alice.service.snapshot()).pending).toBe(1);

    // The relay works: the sync counts as a read, so the runner goes on to a fix.
    await expect(alice.service.sync()).resolves.toBeDefined();
    expect((await alice.service.snapshot()).pending).toBe(1);
    const before = relay.wraps.length;
    clock.now += 1000;
    await alice.service.reportArea(MUNICH);
    expect(await received(relay, before, CAROL, clock.now / 1000)).toEqual(['neighborhood']);
  });

  it('still reports the relay as failing while it refuses our own queued copy for now', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    relay.refusal = 'rate-limited: slow down';
    clock.now += 1000;
    await alice.service.updateSettings({ ...ON, default_level: 'country' });
    // Only our settings copy: there is no area to send yet.
    expect((await alice.service.snapshot()).pending).toBe(1);
    await expect(alice.service.sync()).rejects.toThrow('rate-limited');
  });

  it('deduplicates failed notifications locally and lets another device notify', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    const phone = device(relay, BOB, [verified(ALICE)], clock, {
      notify: () => {
        throw new Error('notifications denied');
      },
    });
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    await phone.service.updateSettings(ON);
    await phone.service.reportArea(BERLIN_FAR);
    clock.now += 1000;
    expect((await phone.service.sync()).notices).toMatchObject([{ level: 'city' }]);

    const tablet = device(relay, BOB, [verified(ALICE)], clock);
    clock.now += 1000;
    expect((await tablet.service.sync()).notices).toMatchObject([{ level: 'city' }]);
    expect(tablet.notices).toHaveLength(1);
    expect((await phone.service.sync()).notices).toEqual([]);
  });

  it('wraps queued changes again one at a time, each going out as soon as it is ready', async () => {
    const dave: Person = { address: FRIENDS[3], keys: keysOf(mallory) };
    const published: number[] = [];
    let counting = false;
    const alice = device(relay, ALICE, [verified(BOB), verified(CAROL), verified(dave)], clock, {
      pause: async () => {
        if (counting) published.push(relay.wraps.length);
      },
    });
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    relay.failPublish = true;
    await alice.service.updateSettings(OFF);
    expect((await alice.service.snapshot()).pending).toBe(4);

    relay.failPublish = false;
    clock.now += 2 * HOUR_MS;
    const before = relay.wraps.length;
    counting = true;
    await alice.service.sync();
    // Our settings and three 'off' cards, older than the backdating: a pause after each.
    expect(published.slice(0, 4)).toEqual([before + 1, before + 2, before + 3, before + 4]);
    expect((await alice.service.snapshot()).pending).toBe(0);
  });

  it('queues at most one settings wrap per recipient', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    const before = relay.wraps.length;
    relay.failPublish = true;
    await (['country', 'neighborhood', 'country'] as const).reduce(async (previous, level) => {
      await previous;
      clock.now += 1000;
      await alice.service.updateSettings({ ...ON, default_level: level });
    }, Promise.resolve());
    // Our own copy and Bob's card, each the newest only.
    expect((await alice.service.snapshot()).pending).toBe(2);

    relay.failPublish = false;
    await alice.service.sync();
    const toBob = relay.wraps.slice(before).filter((wrap) => recipientOf(wrap) === BOB.keys.pubkey);
    expect(toBob).toHaveLength(1);
    expect(await open(toBob[0], BOB.keys, clock.now / 1000)).toMatchObject({
      card: { level: 'country' },
    });
  });

  it('retries an authorized queued area after an unrelated settings edit', async () => {
    const alice = device(relay, ALICE, [verified(BOB), verified(CAROL)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    relay.failPublish = true;
    clock.now += 1000;
    await alice.service.updateSettings({ ...ON, levels: { [BOB.address]: 'country' } });
    clock.now += 1000;
    await alice.service.updateSettings((current) => ({
      ...current,
      levels: { ...current.levels, [CAROL.address]: 'off' },
    }));

    const before = relay.wraps.length;
    relay.failPublish = false;
    await alice.service.sync();

    const toBob = relay.wraps.slice(before).filter((wrap) => recipientOf(wrap) === BOB.keys.pubkey);
    expect(toBob).toHaveLength(1);
    expect(await open(toBob[0], BOB.keys, clock.now / 1000)).toMatchObject({
      card: { level: 'country' },
    });
  });

  it('sends no queued area to a friend who left, only their off card', async () => {
    const friends = [verified(BOB), verified(CAROL)];
    const alice = device(relay, ALICE, friends, clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    relay.failPublish = true;
    clock.now += 1000;
    await alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
    expect((await alice.service.snapshot()).pending).toBe(3);

    friends.splice(0, 1);
    relay.failPublish = false;
    clock.now += HOUR_MS;
    const before = relay.wraps.length;
    await alice.service.sync();
    expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['off']);
    expect(await received(relay, before, CAROL, clock.now / 1000)).toEqual(['neighborhood']);
    expect((await alice.service.snapshot()).pending).toBe(0);
  });

  it('sends a friend found just before a settings change their card on the new settings', async () => {
    const friends = [verified(BOB)];
    let gate: Promise<void> | null = null;
    let enter = () => undefined as void;
    const alice = device(relay, ALICE, [], clock, {
      loadFriends: async () => {
        const waiting = gate;
        gate = null;
        if (waiting) {
          enter();
          await waiting;
        }
        return [...friends];
      },
    });
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    friends.push(verified(CAROL));
    clock.now += HOUR_MS;
    let release!: () => void;
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const before = relay.wraps.length;

    const syncing = alice.service.sync();
    await entered;
    // The change stops the new friends' cards: they wait for its settings.
    const changing = alice.service.updateSettings({ ...ON, levels: { [BOB.address]: 'country' } });
    release();
    await Promise.all([syncing, changing]);
    await alice.service.sync();
    expect(await received(relay, before, CAROL, clock.now / 1000)).toEqual(['city']);
    expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['country']);
  });

  it('applies a change to the stored settings, not to an older copy', async () => {
    const phone = device(relay, ALICE, [verified(BOB)], clock);
    const tablet = device(relay, ALICE, [verified(BOB)], clock);
    await phone.service.updateSettings(ON);
    clock.now += 1000;
    await tablet.service.sync();
    await tablet.service.updateSettings((current) => ({ ...current, default_level: 'country' }));
    clock.now += 1000;
    await phone.service.sync();
    const settings = await phone.service.updateSettings((current) => ({
      ...current,
      levels: { ...current.levels, [BOB.address]: 'off' },
    }));
    expect(settings).toMatchObject({ default_level: 'country', levels: { [BOB.address]: 'off' } });
  });

  describe('switching off and stale settings', () => {
    it('rejects an oversized edit before storing it, and turns off past one stored', async () => {
      const alice = device(relay, ALICE, [verified(BOB)], clock);
      const made = await alice.service.updateSettings(ON);
      const levels = Object.fromEntries(
        Array.from({ length: 900 }, (_, i) => [
          `ak_${i.toString(2).replace(/0/g, 'A').padStart(48, 'C')}`,
          'neighborhood' as const,
        ]),
      );
      const key = `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}:intent`;
      await expect(alice.service.updateSettings({ ...ON, levels })).rejects.toThrow(
        SettingsTooLarge,
      );
      expect(alice.store.data.has(key)).toBe(false);
      alice.store.data.set(
        key,
        JSON.stringify([
          {
            id: 'oversized',
            at: clock.now,
            after: made.seq,
            operations: Object.keys(levels).map((address) => ({
              type: 'friend', address, level: 'neighborhood',
            })),
          },
        ]),
      );
      clock.now += 1000;
      await alice.service.updateSettings({
        operation: { type: 'sharing', enabled: false },
        after: made.seq,
        at: clock.now,
      });
      await alice.service.sync();
      expect((await alice.service.snapshot()).state.settings).toMatchObject({
        enabled: false,
        levels,
      });
      expect((await alice.service.snapshot()).oversized).toBe(true);
      expect(alice.store.data.has(key)).toBe(false);
      const address = Object.keys(levels)[0];
      const reduced = await alice.service.updateSettings((current) => {
        const remaining = Object.entries(current.levels).filter(([friend]) => friend !== address);
        return { ...current, levels: Object.fromEntries(remaining) };
      });
      expect(reduced.levels[address]).toBeUndefined();
      const tablet = device(relay, ALICE, [], clock);
      await tablet.service.sync();
      expect((await tablet.service.snapshot()).state.settings?.enabled).toBe(false);
    });

    it('recovers an Off after a full withdrawal store and an offline restart', async () => {
      const memory = memoryStore();
      const alice = device(relay, ALICE, [verified(BOB)], clock, {
        store: {
          ...memory,
          setItem: async (key, value) => {
            if (key.includes(':outbox:withdrawals')) throw new Error('storage full');
            await memory.setItem(key, value);
          },
        },
      });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      relay.failPublish = true;
      clock.now += 1000;
      const off = await alice.service.updateSettings(OFF);
      const next = device(relay, ALICE, [verified(BOB)], clock, { store: restarted(memory) });
      expect((await next.service.snapshot()).state.settings).toEqual(off);
      const before = relay.wraps.length;
      relay.failPublish = false;
      await next.service.sync();
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['off']);
      expect(await received(relay, before, ALICE, clock.now / 1000)).toEqual(['settings']);
      expect((await next.service.snapshot()).pending).toBe(0);
    });

    it('never treats an expired pending On as a new confirmation', async () => {
      const alice = device(relay, ALICE, [], clock);
      const off = await alice.service.updateSettings(OFF);
      alice.store.data.set(
        `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}:intent`,
        JSON.stringify([
          {
            id: 'old',
            at: clock.now,
            after: off.seq,
            operations: [{ type: 'sharing', enabled: true }],
          },
        ]),
      );
      clock.now += 4 * 24 * HOUR_MS;
      relay.wraps.length = 0;
      const next = device(relay, ALICE, [], clock, { store: restarted(alice.store) });
      await next.service.sync();
      await next.service.reportArea(MUNICH);
      expect((await next.service.snapshot()).state.settings?.enabled).toBe(false);
      expect(await received(relay, 0, ALICE, clock.now / 1000)).toEqual(['settings']);
    });

    it('acknowledges only successful schedules from a mixed notification batch', async () => {
      for (const sender of [BOB, CAROL]) {
        const { service } = device(relay, sender, [verified(ALICE)], clock);
        await service.updateSettings(ON);
        await service.reportArea(BERLIN);
      }
      const friends = [verified(BOB), verified(CAROL)];
      const phone = device(relay, ALICE, friends, clock, {
        notify: async (notice) => {
          if (notice.friend.address === BOB.address) throw new Error('not scheduled');
        },
      });
      await phone.service.updateSettings(ON);
      await phone.service.reportArea(BERLIN);
      await phone.service.sync();
      expect((await phone.service.sync()).notices).toEqual([]);
      const tablet = device(relay, ALICE, friends, clock);
      await tablet.service.sync();
      expect(tablet.notices.map((n) => n.friend.address)).toEqual([BOB.address]);
    });

    it('rebases a tablet edit without copying its stale On over a phone’s Off', async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      const original = await phone.service.updateSettings(ON);
      await phone.service.reportArea(BERLIN);
      await tablet.service.sync();
      clock.now += 1000;
      await phone.service.updateSettings(OFF);
      clock.now += 1000;
      const before = relay.wraps.length;
      await tablet.service.updateSettings({
        after: original.seq,
        at: clock.now,
        operation: { type: 'friend', address: BOB.address, level: 'country' },
      });
      await tablet.service.reportArea(MUNICH);
      await phone.service.sync();
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual([]);
      for (const { service } of [phone, tablet]) {
        expect((await service.snapshot()).state.settings).toMatchObject({
          enabled: false,
          levels: { [BOB.address]: 'country' },
        });
      }
    });

    it('keeps an unseen restriction when deleting an override would grant more access', async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      const original = await phone.service.updateSettings({
        ...ON,
        levels: { [BOB.address]: 'country' },
      });
      await tablet.service.sync();
      clock.now += 1000;
      await phone.service.updateSettings({ ...ON, levels: { [BOB.address]: 'off' } });
      clock.now += 1000;
      const deleted = await tablet.service.updateSettings({
        after: original.seq,
        at: clock.now,
        operation: { type: 'friend', address: BOB.address, level: null },
      });
      expect(deleted.levels[BOB.address]).toBe('off');
    });

    // Two devices editing at once: calls that share locks never overlap.
    it.skipIf(sharedLocks)('protects an equal-sequence restriction from an edit made before the tie was read', async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      const [first, second] = await Promise.all([
        phone.service.updateSettings({ ...ON, levels: { [BOB.address]: 'off' } }),
        tablet.service.updateSettings({ ...ON, levels: { [BOB.address]: 'country' } }),
      ]);
      expect(first.seq).toBe(second.seq);
      clock.now += 1000;
      await tablet.service.updateSettings({
        after: second.seq,
        at: clock.now,
        observed: 'country',
        operation: { type: 'friend', address: BOB.address, level: null },
      });
      await phone.service.sync();
      for (const { service } of [phone, tablet]) expect((await service.snapshot()).state.settings?.levels[BOB.address]).toBe('off');
    });

    it('requires a new explicit On after an unobserved Off could have expired', async () => {
      const phone = device(relay, ALICE, [], clock);
      const tablet = device(relay, ALICE, [], clock);
      const original = await phone.service.updateSettings(ON);
      await tablet.service.sync();
      clock.now += 1000;
      await phone.service.updateSettings(OFF);
      clock.now += 4 * 24 * HOUR_MS;
      relay.wraps.length = 0;
      await tablet.service.sync();
      const next = device(relay, ALICE, [], clock, { store: restarted(tablet.store) });
      await next.service.sync();
      await next.service.reportArea(BERLIN);
      expect(relay.wraps).toHaveLength(0);
      expect(await next.service.snapshot()).toMatchObject({
        suspended: true,
        state: { settings: { enabled: false } },
      });
      await next.service.updateSettings({
        operation: { type: 'sharing', enabled: true },
        after: original.seq,
        at: clock.now,
      });
      await next.service.reportArea(MUNICH);
      expect(await received(relay, 0, ALICE, clock.now / 1000)).toEqual(['settings', 'neighborhood']);
    });

    it('does not grant access from a first device before it has read the inbox', async () => {
      const own = relay.inboxFor(ALICE.keys.pubkey);
      const tablet = device(relay, ALICE, [], clock, {
        inbox: {
          ...own,
          fetch: async () => {
            throw new Error('incomplete');
          },
        },
      });
      await expect(tablet.service.updateSettings(ON)).rejects.toThrow('incomplete');
      expect(await tablet.service.snapshot()).toMatchObject({
        pending: 0,
        state: { settings: null },
      });
      expect(relay.wraps).toEqual([]);
    });

    it('rechecks a card after dialing even when its settings change started first', async () => {
      const own = relay.inboxFor(ALICE.keys.pubkey);
      let release!: () => void;
      let dial!: () => void;
      const dialing = new Promise<void>((resolve) => {
        dial = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let hold = false;
      const alice = device(relay, ALICE, [verified(BOB)], clock, {
        inbox: {
          ...own,
          async publish(wrap, authorize) {
            if (hold && recipientOf(wrap) === BOB.keys.pubkey) {
              dial();
              await gate;
              const check = await authorize?.();
              if (check) check();
            }
            await own.publish(wrap);
          },
        },
      });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      const before = relay.wraps.length;
      hold = true;
      const finer = alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      await dialing;
      const off = alice.service.updateSettings(OFF);
      release();
      await Promise.all([finer, off]);
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['off']);
    });

    it('checks OS permission again when an already encrypted area reaches the socket', async () => {
      const own = relay.inboxFor(ALICE.keys.pubkey);
      let precise = true;
      let downgrade = true;
      const alice = device(relay, ALICE, [verified(BOB)], clock, {
        permission: async () => (precise ? 'neighborhood' : 'city'),
        inbox: {
          ...own,
          async publish(wrap, authorize) {
            if (downgrade && recipientOf(wrap) === BOB.keys.pubkey) precise = false;
            const check = await authorize?.();
            if (check) check();
            await own.publish(wrap);
          },
        },
      });
      await alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      const before = relay.wraps.length;
      await alice.service.reportArea(BERLIN);
      expect(relay.wraps).toHaveLength(before);
      expect((await alice.service.snapshot()).state.own).toBeNull();
      await alice.service.sync();
      await alice.service.reportArea(BERLIN);
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['city']);
      downgrade = false;
      precise = true;
      await alice.service.sync();
      await alice.service.reportArea(MUNICH);
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['city', 'neighborhood']);
    });

    it('interrupts an aged retry between recipients on a second service’s Off', async () => {
      const friends = [verified(BOB), verified(CAROL)];
      let stop = false;
      let change: Promise<unknown> | undefined;
      const alice = device(relay, ALICE, friends, clock, {
        pause: async () => {
          if (stop && relay.wraps.slice(before).some((w) => recipientOf(w) === BOB.keys.pubkey)) {
            stop = false;
            change = other.service.updateSettings(OFF);
          }
        },
      });
      const other = device(relay, ALICE, friends, clock, { store: alice.store });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      relay.failPublish = true;
      await alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      clock.now += 2 * HOUR_MS;
      relay.failPublish = false;
      const before = relay.wraps.length;
      stop = true;
      await alice.service.sync();
      await change;
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['neighborhood', 'off']);
      expect(await received(relay, before, CAROL, clock.now / 1000)).toEqual(['off']);
    });

    it('recovers a local round missed during the initial friend outage exactly once', async () => {
      let failed = true;
      const alice = device(relay, ALICE, [], clock, {
        loadFriends: async () => {
          if (failed) throw new Error('offline');
          return [verified(BOB)];
        },
      });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      failed = false;
      await alice.service.sync();
      await alice.service.sync();
      expect(await received(relay, 0, BOB, clock.now / 1000)).toEqual(['city']);
    });

    it('caps cached and new areas and suspends queued areas when permission expires', async () => {
      let permission: 'denied' | 'neighborhood' | 'city' | 'unavailable' = 'neighborhood';
      const friends = [verified(BOB)];
      const alice = device(relay, ALICE, friends, clock, { permission: async () => permission });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      const before = relay.wraps.length;
      relay.failPublish = true;
      await alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      relay.failPublish = false;
      permission = 'unavailable';
      await alice.service.sync();
      expect((await alice.service.snapshot()).pending).toBe(1);
      permission = 'denied';
      await alice.service.sync();
      await alice.service.reportArea(MUNICH);
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual([]);
      permission = 'city';
      friends.push(verified(CAROL));
      clock.now += 31 * 60_000;
      await alice.service.sync();
      expect(await received(relay, before, CAROL, clock.now / 1000)).toEqual(['city']);
      await alice.service.reportArea(MUNICH);
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['city']);
      permission = 'denied';
      await alice.service.updateSettings(OFF);
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['city', 'off']);
    });

    it('retains unreadable batches across a sync and delivers after storage recovers', async () => {
      const memory = memoryStore();
      let unreadable = false;
      const alice = device(relay, ALICE, [verified(BOB)], clock, {
        store: {
          ...memory,
          getItem: async (key) => {
            if (unreadable && key.endsWith(':outbox')) throw new Error('read failed');
            return memory.getItem(key);
          },
        },
      });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      relay.failPublish = true;
      await alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      const key = `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}:outbox`;
      const batch = memory.data.get(key);
      const before = relay.wraps.length;
      unreadable = true;
      relay.failPublish = false;
      await alice.service.sync();
      expect((await alice.service.snapshot()).outboxError).toBe('unavailable');
      expect(memory.data.get(key)).toBe(batch);
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual([]);
      unreadable = false;
      await alice.service.sync();
      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual(['neighborhood']);
    });

    it("plans new friends' cards on the settings another device just changed", async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      const tabletFriends = [verified(BOB)];
      const tablet = device(relay, ALICE, tabletFriends, clock);
      await phone.service.updateSettings(ON);
      await phone.service.reportArea(BERLIN);
      await tablet.service.sync();
      clock.now += 1000;
      await phone.service.updateSettings(OFF);

      tabletFriends.push(verified(CAROL, clock.now + HOUR_MS));
      clock.now += HOUR_MS;
      const before = relay.wraps.length;
      await tablet.service.sync();
      const toCarol = relay.wraps.slice(before).filter((w) => recipientOf(w) === CAROL.keys.pubkey);
      expect(toCarol).toHaveLength(1);
      expect(await open(toCarol[0], CAROL.keys, clock.now / 1000)).toMatchObject({
        card: { level: 'off' },
      });
    });

    it('sends one round from a new device of an account that shares, not a card and a round', async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      await phone.service.updateSettings(ON);
      await phone.service.reportArea(BERLIN);
      const before = relay.wraps.length;
      clock.now += 1000;
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      await tablet.service.sync();
      await tablet.service.reportArea(MUNICH);
      const toBob = relay.wraps.slice(before).filter((w) => recipientOf(w) === BOB.keys.pubkey);
      expect(toBob).toHaveLength(1);
    });

    it('keeps an Off made while a sync hung, even if the tab closes before its turn', async () => {
      const gated = gatedInbox(relay, ALICE, 2);
      const alice = device(relay, ALICE, [verified(BOB)], clock, { inbox: gated.inbox });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      relay.failPublish = true;
      clock.now += 1000;
      await alice.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      expect((await alice.service.snapshot()).pending).toBe(2);
      clock.now += HOUR_MS;
      alice.service.sync().catch(() => undefined);
      alice.service.updateSettings(OFF).catch(() => undefined);
      await settle();
      // The tab closes with the sync still waiting for the relay, and its locks go with it.
      alice.service.close();
      const store = restarted(alice.store);
      gated.release();
      relay.failPublish = false;

      const next = device(relay, ALICE, [verified(BOB)], clock, { store });
      expect((await next.service.snapshot()).state.settings?.enabled).toBe(false);
      const before = relay.wraps.length;
      // A fix before the next sync sends nothing.
      expect(await next.service.reportArea(BERLIN_FAR)).toEqual([]);
      expect(relay.wraps).toHaveLength(before);

      await next.service.sync();
      const sent = relay.wraps.slice(before).filter((w) => recipientOf(w) === BOB.keys.pubkey);
      expect(sent).toHaveLength(1);
      expect(await open(sent[0], BOB.keys, clock.now / 1000)).toMatchObject({
        card: { level: 'off' },
      });
      const after = await next.service.snapshot();
      expect(after.state.settings?.enabled).toBe(false);
      expect(after.pending).toBe(0);
    });

    it('does not send queued areas after another device turned sharing off', async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      await phone.service.updateSettings(ON);
      await phone.service.reportArea(BERLIN);
      await tablet.service.sync();
      clock.now += 1000;
      relay.failPublish = true;
      await phone.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      expect((await phone.service.snapshot()).pending).toBe(2);

      relay.failPublish = false;
      clock.now += 1000;
      await tablet.service.updateSettings(OFF);
      const before = relay.wraps.length;
      await phone.service.sync();

      expect(relay.wraps.slice(before).map(recipientOf)).not.toContain(BOB.keys.pubkey);
      const snapshot = await phone.service.snapshot();
      expect(snapshot.state.settings?.enabled).toBe(false);
      expect(snapshot.pending).toBe(0);
    });

    it('does not send a queued area finer than another device has since allowed', async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      await phone.service.updateSettings(ON);
      await phone.service.reportArea(BERLIN);
      await tablet.service.sync();
      clock.now += 1000;
      relay.failPublish = true;
      await phone.service.updateSettings({ ...ON, default_level: 'neighborhood' });
      expect((await phone.service.snapshot()).pending).toBe(2);

      relay.failPublish = false;
      clock.now += 1000;
      await tablet.service.updateSettings((current) => ({
        ...current,
        levels: { [BOB.address]: 'country' },
      }));
      const before = relay.wraps.length;
      await phone.service.sync();

      expect(await received(relay, before, BOB, clock.now / 1000)).toEqual([]);
      const snapshot = await phone.service.snapshot();
      expect(snapshot.state.settings?.levels).toEqual({ [BOB.address]: 'country' });
      expect(snapshot.pending).toBe(0);
    });

    it('stops a round when Off is requested between recipients, and sends no self copy', async () => {
      let pauseOnce: Promise<void> | undefined;
      const alice = device(relay, ALICE, [verified(BOB), verified(CAROL)], clock, {
        pause: async () => {
          const paused = pauseOnce;
          pauseOnce = undefined;
          await paused;
        },
      });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      const before = relay.wraps.length;

      let release = () => undefined as void;
      pauseOnce = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reporting = alice.service.reportArea(MUNICH);
      await settle();
      // Friends first: Bob's card is out, Carol's waits.
      expect(relay.wraps.slice(before).map(recipientOf)).toEqual([BOB.keys.pubkey]);
      const switching = alice.service.updateSettings(OFF);
      release();
      await Promise.all([reporting, switching]);

      const nowSec = clock.now / 1000;
      expect(await received(relay, before, BOB, nowSec)).toEqual(['city', 'off']);
      expect(await received(relay, before, CAROL, nowSec)).toEqual(['off']);
      // No device of ours takes the round as sent: only the new settings reach our inbox.
      expect(await received(relay, before, ALICE, nowSec)).toEqual(['settings']);
      expect((await alice.service.snapshot()).state.own?.area).toEqual(BERLIN);
    });

    it('sends no area when pending settings changes cannot be read', async () => {
      const memory = memoryStore();
      let accessible = true;
      const alice = device(relay, ALICE, [verified(BOB)], clock, {
        store: {
          ...memory,
          getItem: (key) => (!accessible && key.endsWith(':intent')
            ? Promise.reject(new Error('intent read failed'))
            : memory.getItem(key)),
        },
      });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      const before = relay.wraps.length;
      accessible = false;

      await expect(alice.service.reportArea(MUNICH)).rejects.toThrow('intent read failed');
      await expect(alice.service.sync()).rejects.toThrow('intent read failed');
      expect(relay.wraps).toHaveLength(before);
    });

    it('sends nothing from a queued friend row without its card', async () => {
      const friends = [verified(BOB), verified(CAROL)];
      const { service, store } = device(relay, ALICE, friends, clock);
      await service.updateSettings(ON);
      await service.reportArea(BERLIN);
      clock.now += 1000;
      relay.failPublish = true;
      await service.updateSettings({
        ...ON,
        levels: { [BOB.address]: 'neighborhood', [CAROL.address]: 'off' },
      });
      const outboxKey = `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}:outbox`;
      const queued = JSON.parse(store.data.get(outboxKey) ?? '[]') as { card?: unknown }[];
      expect(queued).toHaveLength(1);
      const outbox = queued.map((entry) => ({ ...entry, card: undefined }));
      store.data.set(outboxKey, JSON.stringify(outbox));
      service.close();

      const before = relay.wraps.length;
      relay.failPublish = false;
      const recovered = restarted(store);
      const next = device(relay, ALICE, friends, clock, { store: recovered });
      await next.service.sync();

      const toFriends = relay.wraps
        .slice(before)
        .filter((wrap) => recipientOf(wrap) !== ALICE.keys.pubkey);
      expect(toFriends.map(recipientOf)).toEqual([CAROL.keys.pubkey]);
      expect(await open(toFriends[0], CAROL.keys, clock.now / 1000)).toMatchObject({
        card: { level: 'off' },
      });
      expect(recovered.data.get(outboxKey)).toEqual(JSON.stringify(outbox));
      expect((await next.service.snapshot()).outboxError).toBe('corrupt');
      expect((await next.service.snapshot()).pending).toBeGreaterThan(0);
    });

    it('drops a change a closed tab left when another device changed the settings since', async () => {
      const gated = gatedInbox(relay, ALICE);
      const phone = device(relay, ALICE, [verified(BOB)], clock, { inbox: gated.inbox });
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      await phone.service.updateSettings(ON);
      await tablet.service.sync();
      clock.now += 1000;
      void phone.service.sync().catch(() => undefined);
      void phone.service
        .updateSettings({ ...ON, default_level: 'neighborhood' })
        .catch(() => undefined);
      await gated.entered;
      await settle();
      expect(phone.store.data.has(`${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}:intent`)).toBe(true);
      phone.service.close();
      const store = restarted(phone.store);
      gated.release();

      clock.now += 60_000;
      await tablet.service.updateSettings(OFF);
      clock.now += 60_000;
      const next = device(relay, ALICE, [verified(BOB)], clock, { store });
      await next.service.sync();
      const { state, pending } = await next.service.snapshot();
      expect(state.settings).toMatchObject({ enabled: false, default_level: 'city' });
      expect(pending).toBe(0);
    });

    it('applies the last of two changes, even if the tab closes between them', async () => {
      const memory = memoryStore();
      const slow = () => new Promise((resolve) => {
        setTimeout(resolve, 1);
      });
      const store: KeyValueStore & { data: Map<string, string> } = {
        data: memory.data,
        getItem: async (key) => {
          await slow();
          return memory.getItem(key);
        },
        setItem: async (key, value) => {
          await slow();
          return memory.setItem(key, value);
        },
        removeItem: async (key) => {
          await slow();
          return memory.removeItem(key);
        },
      };
      const alice = device(relay, ALICE, [verified(BOB)], clock, { store });
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      clock.now += 1000;
      const first = alice.service.updateSettings(OFF);
      const second = alice.service.updateSettings((current) => ({ ...current, enabled: true }));
      await first;
      alice.service.close();
      await expect(second).rejects.toBeInstanceOf(NearbyClosed);
      expect(memory.data.has(`${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}:intent`)).toBe(true);

      clock.now += 1000;
      const next = device(relay, ALICE, [verified(BOB)], clock, { store: restarted(memory) });
      await next.service.sync();
      expect((await next.service.snapshot()).state.settings?.enabled).toBe(true);
    });

    it('keeps a change a closed tab left when a new one is made on top of it', async () => {
      const gated = gatedInbox(relay, ALICE);
      const alice = device(relay, ALICE, [verified(BOB)], clock, { inbox: gated.inbox });
      await alice.service.updateSettings(ON);
      alice.service.sync().catch(() => undefined);
      alice.service.updateSettings(OFF).catch(() => undefined);
      await settle();
      alice.service.close();
      const store = restarted(alice.store);
      gated.release();

      // Next time, the relay still can't be read, and the user picks another level.
      const own = relay.inboxFor(ALICE.keys.pubkey);
      const next = device(relay, ALICE, [verified(BOB)], clock, {
        store,
        inbox: { ...own, fetch: () => Promise.reject(new Error('relay down')) },
      });
      await expect(next.service.sync()).rejects.toThrow('relay down');
      expect((await next.service.snapshot()).state.settings?.enabled).toBe(false);
      await next.service.updateSettings((current) => ({ ...current, default_level: 'country' }));
      expect((await next.service.snapshot()).state.settings).toMatchObject({
        enabled: false,
        default_level: 'country',
      });
    });

    it('sends a friend who left no area while their off card is stuck, and the card later', async () => {
      const friends = [verified(BOB), verified(CAROL)];
      const alice = device(relay, ALICE, friends, clock);
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      friends.splice(0, 1);
      relay.silent.add(BOB.keys.pubkey);
      clock.now += HOUR_MS;
      await alice.service.sync();
      const before = relay.wraps.length;
      await alice.service.reportArea(MUNICH);
      const round = relay.wraps.slice(before).map(recipientOf);
      expect(round).toContain(CAROL.keys.pubkey);
      expect(round).not.toContain(BOB.keys.pubkey);

      relay.silent.clear();
      clock.now += 1000;
      await alice.service.sync();
      const toBob = relay.wraps.filter((w) => recipientOf(w) === BOB.keys.pubkey);
      expect(await open(toBob[toBob.length - 1], BOB.keys, clock.now / 1000)).toMatchObject({
        card: { level: 'off' },
      });
      expect(Object.keys((await alice.service.snapshot()).friends)).toEqual([CAROL.address]);
    });

    it('sends a friend found while changing settings their card at once', async () => {
      const friends = [verified(BOB)];
      const alice = device(relay, ALICE, friends, clock);
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      friends.push(verified(CAROL, clock.now + HOUR_MS));
      clock.now += HOUR_MS;
      const before = relay.wraps.length;
      await alice.service.updateSettings({ ...ON, levels: { [BOB.address]: 'country' } });
      const toCarol = relay.wraps.slice(before).filter((w) => recipientOf(w) === CAROL.keys.pubkey);
      expect(toCarol).toHaveLength(1);
      expect(await open(toCarol[0], CAROL.keys, clock.now / 1000)).toMatchObject({
        card: { level: 'city' },
      });
    });

    it('wraps a change again when it waited past the backdating, so a device that fetched meanwhile gets it', async () => {
      const own = relay.inboxFor(ALICE.keys.pubkey);
      let offline = false;
      const down = () => Promise.reject(new Error('offline'));
      const phone = device(relay, ALICE, [verified(BOB)], clock, {
        inbox: {
          ...own,
          publish: (wrap) => (offline ? down() : own.publish(wrap)),
          fetch: (since) => (offline ? down() : own.fetch(since)),
        },
      });
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      const bob = device(relay, BOB, [verified(ALICE)], clock);
      await phone.service.updateSettings(ON);
      await phone.service.reportArea(BERLIN);
      await tablet.service.sync();
      await bob.service.updateSettings(ON);
      await bob.service.sync();
      expect((await bob.service.snapshot()).state.cards[ALICE.keys.pubkey]).toMatchObject({
        level: 'city',
      });

      offline = true;
      await phone.service.updateSettings(OFF);
      clock.now += 3 * HOUR_MS;
      await tablet.service.sync();
      await bob.service.sync();
      offline = false;
      clock.now += 1000;
      await expect(phone.service.sync()).resolves.toBeDefined();
      clock.now += 1000;
      await tablet.service.sync();
      await bob.service.sync();
      expect((await tablet.service.snapshot()).state.settings?.enabled).toBe(false);
      expect((await bob.service.snapshot()).state.cards[ALICE.keys.pubkey]).toMatchObject({
        level: 'off',
      });
    });

    it('sends the settings again each day, so a device that comes after their first wrap expired gets them', async () => {
      const phone = device(relay, ALICE, [verified(BOB)], clock);
      const made = await phone.service.updateSettings(ON);
      clock.now += 2 * 24 * HOUR_MS;
      await phone.service.sync();
      clock.now += 2 * 24 * HOUR_MS;
      // What the relay still holds: wraps not yet expired.
      const live = relay.wraps.filter(
        (wrap) => Number(wrap.tags.find((t) => t[0] === 'expiration')?.[1]) > clock.now / 1000,
      );
      relay.wraps.splice(0, relay.wraps.length, ...live);
      const tablet = device(relay, ALICE, [verified(BOB)], clock);
      await tablet.service.sync();
      expect((await tablet.service.snapshot()).state.settings).toEqual(made);
    });

    it('keeps the outbox in a row of its own, and loads the settings when it is unreadable', async () => {
      const alice = device(relay, ALICE, [verified(BOB)], clock);
      await alice.service.updateSettings(ON);
      relay.failPublish = true;
      await alice.service.updateSettings(OFF);
      const key = `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`;
      expect(JSON.parse(alice.store.data.get(key) ?? '{}')).not.toHaveProperty('outbox');
      expect(JSON.parse(alice.store.data.get(`${key}:outbox:settings`) ?? '[]')).not.toHaveLength(
        0,
      );

      const broken = device(relay, ALICE, [verified(BOB)], clock, {
        store: {
          ...alice.store,
          getItem: async (k) => {
            if (k.endsWith(':outbox')) throw new Error('The operation failed for reasons unrelated');
            return alice.store.getItem(k);
          },
        },
      });
      const snapshot = await broken.service.snapshot();
      expect(snapshot.state.settings?.enabled).toBe(false);
      expect(snapshot.pending).toBeGreaterThan(0);
    });

    it('fails instead of starting over when the main row cannot be read', async () => {
      const alice = device(relay, ALICE, [verified(BOB)], clock);
      await alice.service.updateSettings(OFF);
      const saved = new Map(alice.store.data);
      const key = `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`;
      const broken = device(relay, ALICE, [verified(BOB)], clock, {
        store: {
          ...alice.store,
          getItem: async (k) => {
            if (k === key) throw new Error('The operation failed for reasons unrelated');
            return alice.store.getItem(k);
          },
        },
      });
      await expect(broken.service.sync()).rejects.toThrow('unrelated');
      await expect(broken.service.updateSettings(ON)).rejects.toThrow('unrelated');
      expect(alice.store.data.get(key)).toEqual(saved.get(key));
    });

    it('still switches off after its clock ran half a day ahead', async () => {
      const alice = device(relay, ALICE, [verified(BOB)], clock);
      clock.now += 13 * HOUR_MS;
      await alice.service.updateSettings(ON);
      await alice.service.reportArea(BERLIN);
      clock.now -= 13 * HOUR_MS;
      await expect(alice.service.updateSettings(OFF)).resolves.toMatchObject({ enabled: false });
      expect((await alice.service.snapshot()).pending).toBe(0);
    });

    it('keeps no local time in the future, so the friend list still refreshes', async () => {
      const alice = device(relay, ALICE, [verified(BOB)], clock);
      clock.now += 13 * HOUR_MS;
      await alice.service.updateSettings(ON);
      await alice.service.sync();
      clock.now -= 13 * HOUR_MS;
      await alice.service.sync();
      const loads = alice.loads();
      // Not 13.5 hours: the lookup's time counts as now.
      clock.now += 31 * 60_000;
      await alice.service.sync();
      expect(alice.loads()).toBe(loads + 1);
      const { friends } = await alice.service.snapshot();
      expect(friends[BOB.address].verifiedAt).toBeLessThanOrEqual(clock.now);
    });
  });

  it('starts over from a store it cannot read, and still syncs past a broken inbox record', async () => {
    const store = memoryStore();
    const key = `${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`;
    store.data.set(key, JSON.stringify({ state: { v: 2 }, friends: {} }));
    store.data.set(`${key}:inbox`, '{not json');
    const alice = device(relay, ALICE, [verified(BOB)], clock, { store });
    expect((await alice.service.snapshot()).state.settings).toBeNull();
    await alice.service.updateSettings(ON);
    expect((await alice.service.sync()).rejected).toEqual({});
    store.data.set(key, '{not json');
    expect((await alice.service.snapshot()).state.settings).toBeNull();
  });

  it('hands the notifier the verified friend, so it can show their name', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    const seen: VerifiedFriend[] = [];
    const bob = new NearbyService({
      keys: BOB.keys,
      inbox: relay.inboxFor(BOB.keys.pubkey),
      store: memoryStore(),
      loadFriends: async () => [{ ...verified(ALICE), name: 'alice.chain' }],
      notify: (__, friend) => {
        seen.push(friend);
      },
      now: () => clock.now,
    });
    await bob.updateSettings(ON);
    await bob.reportArea(BERLIN_FAR);
    await bob.sync();
    expect(seen).toEqual([{ ...verified(ALICE), name: 'alice.chain' }]);
  });

  it('opens what arrived while the session was locked once it is unlocked', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);
    let locked = false;
    const { identity } = BOB.keys;
    const bob = device(relay, {
      ...BOB,
      keys: {
        ...BOB.keys,
        identity: {
          ...identity,
          nip44Decrypt: (sender, text) => (locked
            ? Promise.reject(new NostrIdentityLockedError())
            : identity.nip44Decrypt(sender, text)),
        },
      },
    }, [verified(ALICE)], clock);
    await bob.service.updateSettings(ON);
    await bob.service.reportArea(BERLIN_FAR);

    locked = true;
    await expect(bob.service.sync()).rejects.toBeInstanceOf(NostrIdentityLockedError);
    expect(bob.notices).toEqual([]);
    locked = false;
    clock.now += 1000;
    expect((await bob.service.sync()).notices).toMatchObject([{ level: 'city' }]);
  });

  it('keeps a round and sync from sharing on settings a queued edit narrows', async () => {
    const memory = memoryStore();
    const tick = () => new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
    const alice = device(relay, ALICE, [verified(BOB)], clock, {
      // Slow enough that calls running side by side would overwrite each other.
      store: {
        getItem: async (key) => {
          await tick();
          return memory.getItem(key);
        },
        setItem: async (key, value) => {
          await tick();
          return memory.setItem(key, value);
        },
        removeItem: async (key) => {
          await tick();
          return memory.removeItem(key);
        },
      },
    });
    await alice.service.updateSettings(ON);
    const before = relay.wraps.length;
    await Promise.all([
      alice.service.reportArea(BERLIN),
      alice.service.sync(),
      alice.service.updateSettings({ ...ON, default_level: 'country' }),
    ]);
    const { state } = await alice.service.snapshot();
    expect(state.own).toBeNull();
    expect(state.settings?.default_level).toBe('country');
    expect(relay.wraps.slice(before).map(recipientOf)).not.toContain(BOB.keys.pubkey);
  });

  it('runs calls one at a time across services for the same account', async () => {
    const own = relay.inboxFor(ALICE.keys.pubkey);
    let down = false;
    const app = device(relay, ALICE, [verified(BOB)], clock, {
      inbox: {
        ...own,
        publish: (wrap) => (down ? Promise.reject(new Error('relay down')) : own.publish(wrap)),
      },
    });
    await app.service.updateSettings(ON);
    const gated = gatedInbox(relay, ALICE, 0);
    const other = device(relay, ALICE, [verified(BOB)], clock, {
      store: app.store,
      inbox: gated.inbox,
    });
    // The other sync read the state before the switch. Run alongside it, its save would
    // drop the switch and the outbox holding its cards, which no relay copy brings back.
    const syncing = other.service.sync();
    down = true;
    const switching = app.service.updateSettings(OFF);
    await settle();
    gated.release();
    await Promise.all([syncing, switching]);
    const snapshot = await app.service.snapshot();
    expect(snapshot.state.settings?.enabled).toBe(false);
    expect(snapshot.pending).toBeGreaterThan(0);
  });
});

describe('NearbyService in several tabs', () => {
  let relay: MemoryRelay;
  let locks: FakeLocks;
  const clock = { now: NOW * 1000 };
  beforeEach(() => {
    relay = new MemoryRelay();
    clock.now = NOW * 1000;
    locks = fakeLocks();
    vi.stubGlobal('navigator', { locks });
    vi.stubGlobal('BroadcastChannel', fakeChannels());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Another tab's view of the same rows: the service keys what a tab runs by the store. */
  const tabOf = (store: KeyValueStore & { data: Map<string, string> }) => ({ ...store });

  it('runs one call at a time across the tabs of an account', async () => {
    const first = device(relay, ALICE, [verified(BOB)], clock);
    await first.service.updateSettings(ON);
    const gated = gatedInbox(relay, ALICE, 0);
    const second = device(relay, ALICE, [verified(BOB)], clock, {
      store: tabOf(first.store),
      inbox: gated.inbox,
    });
    const order: string[] = [];
    const syncing = second.service.sync().then(() => order.push('sync'));
    await settle();
    const switching = first.service.updateSettings(OFF).then(() => order.push('switch'));
    await settle();
    expect(order).toEqual([]);
    gated.release();
    await Promise.all([syncing, switching]);
    expect(order).toEqual(['sync', 'switch']);
    expect((await second.service.snapshot()).state.settings?.enabled).toBe(false);
  });

  it('sends one round when two tabs report the same area', async () => {
    const first = device(relay, ALICE, [verified(BOB)], clock);
    await first.service.updateSettings(ON);
    const second = device(relay, ALICE, [verified(BOB)], clock, { store: tabOf(first.store) });
    const before = relay.wraps.length;
    await Promise.all([first.service.reportArea(BERLIN), second.service.reportArea(BERLIN)]);
    expect(await received(relay, before, BOB, NOW)).toEqual(['city']);
  });

  it('holds areas back in every tab while a settings change runs in one', async () => {
    const alice = device(relay, ALICE, [verified(BOB)], clock);
    await alice.service.updateSettings(ON);
    await alice.service.reportArea(BERLIN);

    const rows = memoryStore();
    const gated = gatedInbox(relay, BOB, 0);
    const syncingTab = device(relay, BOB, [verified(ALICE)], clock, {
      store: rows,
      inbox: gated.inbox,
    });
    let stored: Promise<void> | undefined;
    const settingsTab = device(relay, BOB, [verified(ALICE)], clock, {
      // Until its change is stored, only its lock tells the other tab.
      store: {
        ...tabOf(rows),
        setItem: async (key, value) => {
          if (key.endsWith(':intent')) await stored;
          return rows.setItem(key, value);
        },
      },
    });
    await settingsTab.service.updateSettings(ON);
    await settingsTab.service.reportArea(BERLIN_FAR);

    clock.now += 1000;
    const syncing = syncingTab.service.sync();
    await settle();
    let store = () => {};
    stored = new Promise<void>((resolve) => {
      store = resolve;
    });
    const switching = settingsTab.service.updateSettings(OFF);
    await settle();
    gated.release();
    expect((await syncing).notices).toEqual([]);
    store();
    await switching;
    expect([...syncingTab.notices, ...settingsTab.notices]).toEqual([]);
    await settle();
    const { held, pending } = await locks.query();
    expect([...held, ...pending].map(({ name }) => name)).toEqual([]);
  });
});
