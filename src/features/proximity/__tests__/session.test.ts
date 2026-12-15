// @vitest-environment node
import { hexToBytes } from '@noble/hashes/utils.js';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { CONFIG } from '@/config';
import type { UserKeys } from '@/features/chat/core/types';
import { NostrIdentityLockedError } from '@/features/chat/identity/revocable-identity';
import { roomKeySession } from '@/features/chat/session/room-session';
import { clearChatStore, setChatStore } from '@/features/chat/storage/chat-store';
import { createInMemoryKeyValueStore } from '@/features/chat/storage/kv-store';

import { isNearbyConfigured, nearbyRelayUrl } from '../config';
import { CARD_LIFETIME_SEC, wrapCard } from '../protocol';
import {
  alice, BERLIN, bob, mallory, MUNICH, NOW,
} from '../protocol/__tests__/fixtures';
import type { Inbox } from '../relay';
import { friendRevocations } from '../revocations';
import { NearbyClosed, type NearbyService } from '../service';
import { createNearbyService, nearbyIdentity } from '../session';
import { nearbyChatStore } from '../store';
import {
  ALICE, BOB, CAROL, MemoryRelay, memoryStore, open, type Person, recipientOf,
} from './helpers';

const relay = new MemoryRelay();
const contractsAsked: string[] = [];

vi.mock('../relay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../relay')>()),
  NearbyRelay: class {
    private readonly inbox: Inbox;

    constructor(_url: string, keys: { pubkey: string }) {
      this.inbox = relay.inboxFor(keys.pubkey);
    }

    publish(...args: Parameters<Inbox['publish']>) {
      return this.inbox.publish(...args);
    }

    fetch(since?: number) {
      return this.inbox.fetch(since);
    }

    close() {
      this.inbox.close();
    }

    disconnect() {
      this.inbox.disconnect();
    }
  },
}));

const contracts: Record<string, Record<string, () => Promise<{ decodedResult: unknown }>>> = {
  ct_social: {
    get_relationship: async () => ({
      decodedResult: {
        a_follows_b: true, b_follows_a: true, a_blocked_b: false, b_blocked_a: false,
      },
    }),
    get_lifecycle: async () => ({ decodedResult: [undefined, 0n, false, false] }),
  },
  ct_links: {
    get_link: async () => ({ decodedResult: BOB.keys.pubkey }),
  },
};

const listed = {
  // The API's key is a hint only: the chain's is the one used.
  items: [{ address: BOB.address, publicName: 'bob.chain', nostrPubkey: mallory.pub }],
  nextCursor: null,
};
let listMutual = async () => listed;

vi.mock('../social-graph', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../social-graph')>()),
  listMutualFollows: () => listMutual(),
  nodeContracts: () => async ({ address }: { address: string }) => {
    contractsAsked.push(address);
    return contracts[address] ?? {};
  },
}));

const PINNED = {
  SOCIAL_GRAPH_CONTRACT_ADDRESS: 'ct_social',
  ADDRESS_LINK_CONTRACT_ADDRESS: 'ct_links',
} as const;

const userKeys = ({ secHex, pub }: { secHex: string; pub: string }): UserKeys => ({
  privateKey: secHex,
  publicKey: pub,
  npub: npubEncode(pub),
  nsec: nsecEncode(hexToBytes(secHex)),
});

const note = {
  kind: 1, created_at: 1, tags: [], content: 'hello',
};
const ON = { enabled: true, default_level: 'city' as const, levels: {} };

describe('friends nearby session', () => {
  const saved = { ...CONFIG };
  beforeEach(() => {
    Object.assign(CONFIG, PINNED, { NEARBY_RELAY_URL: 'wss://nearby.example.com' });
    const { data } = memoryStore();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    });
  });
  afterEach(() => {
    Object.assign(CONFIG, saved);
    roomKeySession.lock();
    clearChatStore();
    contractsAsked.length = 0;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('runs only on a relay a page over https can open', () => {
    expect(nearbyRelayUrl()).toBe('wss://nearby.example.com');
    CONFIG.NEARBY_RELAY_URL = 'ws://localhost:8080';
    expect(nearbyRelayUrl()).toBe('ws://localhost:8080');
    CONFIG.NEARBY_RELAY_URL = 'ws://nearby.example.com';
    expect(nearbyRelayUrl()).toBeNull();
    CONFIG.NEARBY_RELAY_URL = ' ';
    expect(nearbyRelayUrl()).toBeNull();
    expect(isNearbyConfigured()).toBe(false);
  });

  it('stays hidden on a network without a pinned social graph contract', () => {
    expect(isNearbyConfigured()).toBe(true);
    CONFIG.SOCIAL_GRAPH_CONTRACT_ADDRESS = undefined;
    expect(isNearbyConfigured()).toBe(false);
    const account = { address: ALICE.address, pubkey: alice.pub, notify: () => {} };
    expect(() => createNearbyService(account)).toThrow('not configured');
  });

  it("keeps its state in the chat store, only while chat holds the account's key", async () => {
    const store = nearbyChatStore(alice.pub);
    expect(nearbyChatStore(alice.pub)).toBe(store);
    await expect(store.getItem('nearby:v1:x')).rejects.toBeInstanceOf(NostrIdentityLockedError);
    roomKeySession.unlock(userKeys(alice));
    await expect(store.getItem('nearby:v1:x')).rejects.toBeInstanceOf(NostrIdentityLockedError);
    // Bound for another account, e.g. by a start that a switch overtook.
    setChatStore(createInMemoryKeyValueStore(), bob.pub);
    await expect(store.getItem('nearby:v1:x')).rejects.toBeInstanceOf(NostrIdentityLockedError);

    const chat = createInMemoryKeyValueStore();
    setChatStore(chat, alice.pub);
    await store.setItem('nearby:v1:x', 'state');
    expect(await chat.getItem('nearby:v1:x')).toBe('state');

    // Another account's session: its store must not get this account's rows.
    roomKeySession.unlock(userKeys(bob));
    await expect(store.setItem('nearby:v1:y', 'state')).rejects.toBeInstanceOf(
      NostrIdentityLockedError,
    );
    await expect(store.removeItem('nearby:v1:x')).rejects.toBeInstanceOf(NostrIdentityLockedError);
    expect(await chat.getAllKeys()).toEqual(['nearby:v1:x']);
  });

  it("signs with the account's key only, and never counts as chat activity", async () => {
    const touch = vi.spyOn(roomKeySession, 'touch');
    const identity = nearbyIdentity(alice.pub);
    await expect(identity.signEvent(note)).rejects.toBeInstanceOf(NostrIdentityLockedError);

    roomKeySession.unlock(userKeys(alice));
    expect((await identity.signEvent(note)).pubkey).toBe(alice.pub);
    const sealed = await identity.nip44Encrypt(bob.pub, 'card');
    expect(await bob.identity.nip44Decrypt(alice.pub, sealed)).toBe('card');
    expect(touch).not.toHaveBeenCalled();

    roomKeySession.unlock(userKeys(bob));
    await expect(identity.signEvent(note)).rejects.toBeInstanceOf(NostrIdentityLockedError);
    await expect(identity.nip44Decrypt(bob.pub, sealed)).rejects.toBeInstanceOf(
      NostrIdentityLockedError,
    );
  });

  it('confirms friends on the pinned contracts, with the key the chain holds', async () => {
    roomKeySession.unlock(userKeys(alice));
    setChatStore(createInMemoryKeyValueStore(), alice.pub);
    const service = createNearbyService({
      address: ALICE.address, pubkey: alice.pub, notify: () => {},
    });
    await service.updateSettings(ON);
    await service.reportArea(BERLIN);
    const { friends } = await service.snapshot();
    expect(Object.values(friends)).toMatchObject([
      { address: BOB.address, pubkey: BOB.keys.pubkey, name: 'bob.chain' },
    ]);
    expect([...new Set(contractsAsked)].sort()).toEqual(['ct_links', 'ct_social']);
    const recipients = relay.wraps.map(recipientOf);
    expect(recipients).toContain(BOB.keys.pubkey);
    expect(recipients).not.toContain(mallory.pub);

    // After an account switch, chat holds another key.
    roomKeySession.unlock(userKeys(bob));
    await expect(service.sync()).rejects.toBeInstanceOf(NearbyClosed);
    service.close();
  });

  describe('after an unfollow or block confirmed here', () => {
    let nowMs: number;
    let viewer: string;
    let accounts = 0;
    let service: NearbyService;
    const notify = vi.fn();
    const start = () => createNearbyService({ address: viewer, pubkey: alice.pub, notify });
    const revocations = () => friendRevocations(CONFIG.NETWORK, viewer);
    /** What each wrap to `who` held: a card's level, else its type. */
    const received = (who: Person) => Promise.all(relay.wraps
      .filter((wrap) => recipientOf(wrap) === who.keys.pubkey)
      .map(async (wrap) => {
        const message = await open(wrap, who.keys, nowMs / 1000);
        return message.type === 'card' ? message.card.level : message.type;
      }));

    beforeEach(async () => {
      nowMs = NOW * 1000;
      vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
      // An account of this key no other test uses: revocations last for the page.
      accounts += 1;
      viewer = `${CAROL.address}${accounts}`;
      relay.wraps.length = 0;
      notify.mockClear();
      roomKeySession.unlock(userKeys(alice));
      setChatStore(createInMemoryKeyValueStore(), alice.pub);
      service = start();
      await service.updateSettings(ON);
      await service.reportArea(BERLIN);
      expect(await received(BOB)).toEqual(['city']);
    });
    afterEach(() => {
      service.close();
      listMutual = async () => listed;
    });

    it('leaves the friend out while the chain still shows the follow', async () => {
      await revocations().confirm('unfollow', BOB.address);
      expect((await service.snapshot()).friends).toEqual({});
      expect(await received(BOB)).toEqual(['city', 'off']);
    });

    it('withdraws on a block confirmed mid-lookup, and shows no match from them', async () => {
      nowMs += 31 * 60_000;
      const nowSec = nowMs / 1000;
      relay.wraps.push(await wrapCard(
        {
          ...BERLIN, v: 1, seq: nowMs, valid_until: nowSec + CARD_LIFETIME_SEC,
        },
        BOB.keys.identity,
        alice.pub,
        nowSec,
      ));
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        listMutual = async () => {
          listMutual = async () => listed;
          resolve();
          await released;
          return listed;
        };
      });
      const syncing = service.sync({ manual: true });
      await entered;
      await revocations().confirm('block', BOB.address);
      release();
      expect((await syncing).notices).toEqual([]);
      expect(notify).not.toHaveBeenCalled();
      expect((await service.snapshot()).friends[BOB.address]).toBeUndefined();
      await service.reportArea(MUNICH);
      expect(await received(BOB)).toEqual(['city', 'off']);
    });

    it('withdraws a queued area when the unfollow confirmed offline', async () => {
      relay.busy.add(BOB.keys.pubkey);
      await service.updateSettings((current) => ({
        ...current,
        levels: { [BOB.address]: 'neighborhood' },
      }));
      expect((await service.snapshot()).pending).toBeGreaterThan(0);
      await revocations().confirm('unfollow', BOB.address);
      expect((await service.snapshot()).friends[BOB.address]).toBeUndefined();
      service.close();
      relay.busy.clear();
      service = start();
      await service.sync({ manual: true });
      await service.reportArea(MUNICH);
      expect(await received(BOB)).toEqual(['city', 'off']);
      expect((await service.snapshot()).pending).toBe(0);
    });

    it('withdraws once a service runs again, when the block confirmed while none did', async () => {
      service.close();
      await revocations().confirm('block', BOB.address);
      service = start();
      expect((await service.snapshot()).friends[BOB.address]).toBeUndefined();
      await service.sync({ manual: true });
      expect(await received(BOB)).toEqual(['city', 'off']);
    });
  });
});
