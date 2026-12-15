// @vitest-environment node
/**
 * Against a running groups_relay with the private inbox (branch
 * features/private-inbox), e.g.
 * `NEARBY_RELAY_URL=ws://localhost:8080 npm run test:nearby-relay`, which
 * fails without the URL. Without one, `DM_LOCAL_E2E=1` runs them against the
 * test relay's private inbox, as CI does; plain `npm test` skips them. Fresh
 * keys per test, so old data on the relay is harmless and each test stands alone.
 */
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Filter } from 'nostr-tools/filter';
import {
  type EventTemplate,
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  type NostrEvent,
} from 'nostr-tools/pure';
import { Relay } from 'nostr-tools/relay';
import {
  afterAll, beforeAll, describe, expect, it,
} from 'vitest';

import { waitForAuthChallenge } from '@/features/chat/nostr/auth-challenge';

import { startNostrRelay } from '../../../../e2e/helpers/nostr-relay';

import type { Notice } from '../engine';
import { NearbyKind } from '../protocol';
import {
  BERLIN, BERLIN_FAR, FRIENDS, identityOf,
} from '../protocol/__tests__/fixtures';
import { type Keys, NearbyRelay } from '../relay';
import { NearbyService } from '../service';
import { memoryStore } from './helpers';

const relayUrl = process.env.NEARBY_RELAY_URL;
if (!relayUrl && process.env.npm_lifecycle_event === 'test:nearby-relay') {
  throw new Error('Set NEARBY_RELAY_URL, e.g. ws://localhost:8080');
}
const local = !relayUrl && !!process.env.DM_LOCAL_E2E;
let url = relayUrl ?? '';
const TIMEOUT = 30_000;

/** With the raw key too, to read the relay the way a client other than ours would. */
type TestKeys = Keys & { secret: Uint8Array };

const freshKeys = (): TestKeys => {
  const secret = generateSecretKey();
  return { secret, identity: identityOf(bytesToHex(secret)), pubkey: getPublicKey(secret) };
};

function device(keys: Keys, friend: { address: string; keys: Keys }) {
  const notices: Notice[] = [];
  const inbox = new NearbyRelay(url, keys);
  const service = new NearbyService({
    keys,
    inbox,
    store: memoryStore(),
    loadFriends: async (_previous, nowMs) => [
      {
        address: friend.address, pubkey: friend.keys.pubkey, name: null, verifiedAt: nowMs,
      },
    ],
    notify: (notice) => {
      notices.push(notice);
    },
  });
  return { service, notices, inbox };
}

/** Raw REQ as `keys` (or anonymously): the events served before EOSE, or the CLOSED reason. */
async function readAs(
  keys: TestKeys | null,
  filter: Filter,
): Promise<{ events: NostrEvent[]; closed?: string }> {
  const relay = new Relay(url);
  if (keys) relay.onauth = async (t: EventTemplate) => finalizeEvent(t, keys.secret);
  await relay.connect();
  if (keys) {
    await waitForAuthChallenge(relay, 3000);
    await relay.auth(async (t) => finalizeEvent(t, keys.secret));
  }
  try {
    return await new Promise((resolve) => {
      const events: NostrEvent[] = [];
      const sub = relay.subscribe([filter], {
        onevent: (e) => {
          events.push(e);
        },
        oneose: () => {
          sub.close();
          resolve({ events });
        },
        onclose: (reason) => resolve({ events, closed: reason }),
      });
    });
  } finally {
    relay.close();
  }
}

describe.skipIf(!relayUrl && !local)('friends nearby over the relay', () => {
  let testRelay: Awaited<ReturnType<typeof startNostrRelay>> | undefined;
  beforeAll(async () => {
    if (!local) return;
    testRelay = await startNostrRelay(0, { privateInbox: true });
    url = testRelay.url;
  });

  const ON = { enabled: true, default_level: 'city' as const, levels: {} };
  const devices: ReturnType<typeof device>[] = [];
  const make = (...args: Parameters<typeof device>) => {
    const d = device(...args);
    devices.push(d);
    return d;
  };

  /**
   * Two new friends sharing in the same city. Bob's inbox then holds Alice's
   * card and his own settings and area copies.
   */
  async function friendsInBerlin() {
    const alice = { address: FRIENDS[0], keys: freshKeys() };
    const bob = { address: FRIENDS[1], keys: freshKeys() };
    const a = make(alice.keys, bob);
    const b = make(bob.keys, alice);
    await a.service.updateSettings(ON);
    await b.service.updateSettings(ON);
    await a.service.reportArea(BERLIN);
    await b.service.reportArea(BERLIN_FAR);
    return {
      alice, bob, a, b,
    };
  }

  afterAll(async () => {
    devices.forEach((d) => d.inbox.close());
    await testRelay?.close();
  });

  it(
    'tells mutual friends in the same city, once, and keeps a second device quiet',
    async () => {
      const {
        alice, bob, a, b,
      } = await friendsInBerlin();

      expect((await b.service.sync()).notices).toMatchObject([
        { friend: { address: alice.address }, level: 'city' },
      ]);
      expect((await a.service.sync()).notices).toMatchObject([
        { friend: { address: bob.address }, level: 'city' },
      ]);
      expect((await b.service.sync()).notices).toEqual([]);

      const tablet = make(bob.keys, alice);
      const synced = await tablet.service.sync();
      expect(synced.notices).toEqual([]);
      const { state } = await tablet.service.snapshot();
      expect(state.own?.area).toEqual(BERLIN_FAR);
      expect(state.settings).toMatchObject(ON);
    },
    TIMEOUT,
  );

  it(
    'serves gift wraps only to their recipient, after AUTH',
    async () => {
      const { bob } = await friendsInBerlin();
      const carol = freshKeys();
      await make(carol, bob).service.updateSettings(ON);
      const inboxOf = (pubkey: string) => ({ kinds: [NearbyKind.GiftWrap], '#p': [pubkey] });
      const filter = inboxOf(bob.keys.pubkey);
      const anonymous = await readAs(null, filter);
      expect(anonymous.closed).toMatch(/^auth-required/);

      // Carol is logged in, as her own inbox shows; Bob's still serves her nothing.
      expect((await readAs(carol, inboxOf(carol.pubkey))).events.length).toBeGreaterThan(0);
      const asCarol = await readAs(carol, filter);
      expect(asCarol.events).toEqual([]);
      expect(asCarol.closed ?? '').not.toMatch(/^auth-required/);

      const asBob = await readAs(bob.keys, filter);
      expect(asBob.events.length).toBeGreaterThan(0);
      expect(
        asBob.events.every((e) => e.tags.some((t) => t[0] === 'p' && t[1] === bob.keys.pubkey)),
      ).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'pages through an inbox larger than one response',
    async () => {
      const { bob } = await friendsInBerlin();
      const whole = new NearbyRelay(url, bob.keys);
      const paged = new NearbyRelay(url, bob.keys, 2);
      try {
        const all = await whole.fetch();
        const ids = (await paged.fetch()).map((e) => e.id).sort();
        expect(all.length).toBeGreaterThan(2);
        expect(ids).toEqual(all.map((e) => e.id).sort());
      } finally {
        whole.close();
        paged.close();
      }
    },
    TIMEOUT,
  );
});
