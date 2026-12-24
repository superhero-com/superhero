// @vitest-environment node
import { npubEncode } from 'nostr-tools/nip19';
import { describe, expect, it } from 'vitest';

import {
  type ChainReader,
  fetchMutual,
  FRIEND_TRUST_MS,
  type IMutualFollow,
  type ISocialGraphRelationship,
  type MutualFollowsPage,
  normalizePubkey,
  type VerifiedFriend,
  verifyFriends,
} from '../friends';
import { mallory } from '../protocol/__tests__/fixtures';
import {
  ALICE, BOB, CAROL, type Person,
} from './helpers';

const HOUR_MS = 3600 * 1000;
const ME = { address: ALICE.address, pubkey: ALICE.keys.pubkey };
const MUTUAL: ISocialGraphRelationship = {
  viewerFollowsTarget: true,
  targetFollowsViewer: true,
  viewerBlockedTarget: false,
  targetBlockedViewer: false,
};

const item = (who: Person, key: string | null = who.keys.pubkey): IMutualFollow => ({
  address: who.address,
  publicName: `name of ${who.address.slice(3, 8)}`,
  nostrPubkey: key,
});

function chain(
  relations: Record<string, ISocialGraphRelationship>,
  links: Record<string, string | null>,
): ChainReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    retired: async () => false,
    relationship: async (_viewer, target) => {
      calls.push(`relationship ${target}`);
      if (!(target in relations)) throw new Error('node unreachable');
      return relations[target];
    },
    nostrLink: async (address) => {
      calls.push(`link ${address}`);
      return links[address] ?? null;
    },
  };
}

describe('normalizePubkey', () => {
  it('accepts hex and npub, nothing else', () => {
    const hex = BOB.keys.pubkey;
    expect(normalizePubkey(hex.toUpperCase())).toBe(hex);
    expect(normalizePubkey(` ${npubEncode(hex)} `)).toBe(hex);
    expect(normalizePubkey('nsec1abc')).toBeNull();
    expect(normalizePubkey(hex.slice(2))).toBeNull();
    expect(normalizePubkey(null)).toBeNull();
  });
});

describe('fetchMutual', () => {
  it('follows the cursor to the last page', async () => {
    const cursors: (string | undefined)[] = [];
    const pages: Record<string, MutualFollowsPage> = {
      '': { items: [item(BOB)], nextCursor: 'c1' },
      c1: { items: [item(CAROL, null)], nextCursor: null },
    };
    const items = await fetchMutual(async (cursor) => {
      cursors.push(cursor);
      return pages[cursor ?? ''];
    });
    expect(items.map((i) => [i.address, i.nostrPubkey])).toEqual([
      [BOB.address, BOB.keys.pubkey],
      [CAROL.address, null],
    ]);
    expect(cursors).toEqual([undefined, 'c1']);
  });

  it('fails when a page fails', async () => {
    await expect(
      fetchMutual(async () => {
        throw new Error('Social graph unavailable (503)');
      }),
    ).rejects.toThrow('503');
  });
});

describe('verifyFriends', () => {
  const NOW_MS = 1_780_000_000_000;
  const pinnedBob = (): VerifiedFriend => ({
    address: BOB.address,
    pubkey: BOB.keys.pubkey,
    name: null,
    verifiedAt: NOW_MS,
  });

  it('takes the key from the chain, not the API', async () => {
    const reader = chain({ [BOB.address]: MUTUAL }, { [BOB.address]: npubEncode(BOB.keys.pubkey) });
    const friends = await verifyFriends(
      ME,
      [item(BOB, mallory.pub)],
      reader,
      {},
      NOW_MS,
    );
    expect(friends).toEqual([
      {
        address: BOB.address,
        pubkey: BOB.keys.pubkey,
        name: item(BOB).publicName,
        verifiedAt: NOW_MS,
      },
    ]);
  });

  it.each([
    ['one-way follow', { ...MUTUAL, targetFollowsViewer: false }],
    ['we unfollowed them', { ...MUTUAL, viewerFollowsTarget: false }],
    ['we blocked them', { ...MUTUAL, viewerBlockedTarget: true }],
    ['they blocked us', { ...MUTUAL, targetBlockedViewer: true }],
  ])('drops a friend on %s', async (_, relation) => {
    const reader = chain({ [BOB.address]: relation }, { [BOB.address]: BOB.keys.pubkey });
    expect(await verifyFriends(ME, [item(BOB)], reader, {}, NOW_MS)).toEqual([]);
  });

  it('drops everyone once the contract is retired, and keeps them when that read fails', async () => {
    const reader = chain({ [BOB.address]: MUTUAL }, { [BOB.address]: BOB.keys.pubkey });
    const previous = { [BOB.address]: pinnedBob() };
    reader.retired = async () => true;
    expect(await verifyFriends(ME, [item(BOB)], reader, previous, NOW_MS)).toEqual([]);
    expect(await verifyFriends(ME, [item(BOB)], reader, {}, NOW_MS)).toEqual([]);

    reader.retired = async () => {
      throw new Error('node unreachable');
    };
    expect(await verifyFriends(ME, [item(BOB)], reader, {}, NOW_MS)).toEqual([
      expect.objectContaining({ address: BOB.address, pubkey: BOB.keys.pubkey }),
    ]);
  });

  it('drops a key that is ours, or that two addresses link', async () => {
    const reader = chain(
      { [BOB.address]: MUTUAL, [CAROL.address]: MUTUAL },
      { [BOB.address]: BOB.keys.pubkey, [CAROL.address]: npubEncode(BOB.keys.pubkey) },
    );
    expect(await verifyFriends(ME, [item(BOB), item(CAROL)], reader, {}, NOW_MS)).toEqual([]);
    // Only one of them listed: the other still links the key, as a pinned confirmation shows.
    const previous = { [CAROL.address]: { ...pinnedBob(), address: CAROL.address } };
    expect(await verifyFriends(ME, [item(BOB)], reader, previous, NOW_MS)).toEqual([]);

    const ours = chain({ [BOB.address]: MUTUAL }, { [BOB.address]: ALICE.keys.pubkey });
    expect(await verifyFriends(ME, [item(BOB)], ours, {}, NOW_MS)).toEqual([]);
  });

  it('drops friends without a linked key, and ourselves', async () => {
    const reader = chain({ [BOB.address]: MUTUAL, [ALICE.address]: MUTUAL }, {});
    const friends = await verifyFriends(
      ME,
      [item(BOB), item(CAROL, null), item(ALICE)],
      reader,
      {},
      NOW_MS,
    );
    expect(friends).toEqual([]);
    expect(reader.calls).toEqual([`relationship ${BOB.address}`, `link ${BOB.address}`]);
  });

  it('reuses a confirmation for a day', async () => {
    const reader = chain({}, {});
    const later = NOW_MS + 23 * HOUR_MS;
    const previous = { [BOB.address]: pinnedBob() };
    expect(
      await verifyFriends(ME, [item(BOB)], reader, previous, later),
    ).toEqual([{ ...pinnedBob(), name: item(BOB).publicName }]);
    expect(reader.calls).toEqual([]);
  });

  it('re-checks early when the API reports another key, and keeps the chain key', async () => {
    const reader = chain({ [BOB.address]: MUTUAL }, { [BOB.address]: BOB.keys.pubkey });
    const previous = { [BOB.address]: pinnedBob() };
    const soon = await verifyFriends(
      ME,
      [item(BOB, mallory.pub)],
      reader,
      previous,
      NOW_MS + 60_000,
    );
    expect(reader.calls).toEqual([]);
    expect(soon.map((friend) => friend.pubkey)).toEqual([BOB.keys.pubkey]);

    const later = await verifyFriends(
      ME,
      [item(BOB, mallory.pub)],
      reader,
      previous,
      NOW_MS + HOUR_MS,
    );
    expect(reader.calls).toHaveLength(2);
    expect(later).toEqual([
      {
        address: BOB.address,
        pubkey: BOB.keys.pubkey,
        name: item(BOB).publicName,
        verifiedAt: NOW_MS + HOUR_MS,
      },
    ]);
  });

  it('follows a key the friend changed on-chain', async () => {
    const reader = chain({ [BOB.address]: MUTUAL }, { [BOB.address]: CAROL.keys.pubkey });
    const friends = await verifyFriends(
      ME,
      [item(BOB, CAROL.keys.pubkey)],
      reader,
      { [BOB.address]: pinnedBob() },
      NOW_MS + HOUR_MS,
    );
    expect(friends.map((friend) => friend.pubkey)).toEqual([CAROL.keys.pubkey]);
  });

  it('keeps a recent confirmation while the chain is unreachable, but not for ever', async () => {
    const reader = chain({}, {});
    reader.nostrLink = async () => {
      throw new Error('node unreachable');
    };
    const previous = { [BOB.address]: pinnedBob() };
    const later = NOW_MS + 25 * HOUR_MS;
    const kept = await verifyFriends(ME, [item(BOB)], reader, previous, later);
    expect(kept).toHaveLength(1);
    expect(await verifyFriends(ME, [item(BOB)], reader, {}, later)).toEqual([]);
    const tooOld = NOW_MS + FRIEND_TRUST_MS;
    expect(await verifyFriends(ME, [item(BOB)], reader, previous, tooOld)).toEqual([]);
  });

  it('drops a blocked friend even when their link cannot be read', async () => {
    const reader = chain({ [BOB.address]: { ...MUTUAL, targetBlockedViewer: true } }, {});
    reader.nostrLink = () => new Promise(() => {
      // Never answers.
    });
    const previous = { [BOB.address]: pinnedBob() };
    const later = NOW_MS + 25 * HOUR_MS;
    expect(await verifyFriends(ME, [item(BOB)], reader, previous, later)).toEqual([]);
  });

  it.each([
    ['removed', null],
    ['changed', CAROL.keys.pubkey],
  ])('drops a %s key when the relationship read fails', async (_name, nextKey) => {
    const previous = { [BOB.address]: pinnedBob() };
    const later = NOW_MS + 25 * HOUR_MS;
    const reader = chain({}, { [BOB.address]: nextKey });
    expect(await verifyFriends(ME, [item(BOB)], reader, previous, later)).toEqual([]);
  });

  // NIP-44 can't encrypt to such a key, and one failed wrap would fail its whole batch.
  it.each([
    ['all zeros', '0'.repeat(64)],
    ['not on the curve', `${'0'.repeat(63)}5`],
  ])('drops a linked key that is %s', async (_name, key) => {
    const reader = chain({ [BOB.address]: MUTUAL }, { [BOB.address]: key });
    expect(normalizePubkey(key)).toBe(key);
    expect(await verifyFriends(ME, [item(BOB, key)], reader, {}, NOW_MS)).toEqual([]);
    const previous = { [BOB.address]: pinnedBob() };
    expect(
      await verifyFriends(ME, [item(BOB, key)], reader, previous, NOW_MS + HOUR_MS),
    ).toEqual([]);
  });

  it('keeps a friend the API stopped listing while the chain still confirms them', async () => {
    const reader = chain({ [BOB.address]: MUTUAL }, { [BOB.address]: BOB.keys.pubkey });
    const friends = await verifyFriends(
      ME,
      [],
      reader,
      { [BOB.address]: pinnedBob() },
      NOW_MS + HOUR_MS,
    );
    expect(friends).toEqual([{ ...pinnedBob(), verifiedAt: NOW_MS + HOUR_MS }]);
  });

  it('drops a friend the API stopped listing once the chain agrees, or can not say', async () => {
    const previous = { [BOB.address]: pinnedBob() };
    const unfollowed = chain(
      { [BOB.address]: { ...MUTUAL, targetFollowsViewer: false } },
      { [BOB.address]: BOB.keys.pubkey },
    );
    expect(await verifyFriends(ME, [], unfollowed, previous, NOW_MS)).toEqual([]);
    expect(await verifyFriends(ME, [], chain({}, {}), previous, NOW_MS)).toEqual([]);
  });
});
