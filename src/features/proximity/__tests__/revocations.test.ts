import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { type ISocialGraphRelationship, verifyFriends } from '../friends';
import { NOW } from '../protocol/__tests__/fixtures';
import { type friendRevocations as FriendRevocationsOf, REVOKED_FOR_MS } from '../revocations';
import {
  ALICE, BOB, CAROL, verified,
} from './helpers';

const NETWORK = 'ae_mainnet';
const MUTUAL: ISocialGraphRelationship = {
  viewerFollowsTarget: true,
  targetFollowsViewer: true,
  viewerBlockedTarget: false,
  targetBlockedViewer: false,
};
const chain = {
  relationship: vi.fn(async () => MUTUAL),
  nostrLink: vi.fn(async () => BOB.keys.pubkey),
  retired: async () => false,
};
const ME = { address: ALICE.address, pubkey: ALICE.keys.pubkey };
const bobListed = [{ address: BOB.address, nostrPubkey: BOB.keys.pubkey, publicName: null }];

/** The module as a page load finds it: nothing in memory, only what localStorage kept. */
async function reloaded(): Promise<typeof FriendRevocationsOf> {
  vi.resetModules();
  return (await import('../revocations')).friendRevocations;
}

describe('friend revocations', () => {
  let friendRevocations: typeof FriendRevocationsOf;
  const restrictions = () => friendRevocations(NETWORK, ALICE.address);
  beforeEach(async () => {
    localStorage.clear();
    friendRevocations = await reloaded();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    chain.relationship.mockClear();
  });

  it('keeps a restriction for its viewer, network and friend only, across a reload', async () => {
    const revoked = restrictions();
    const pending = revoked.confirm('block', BOB.address);
    expect(revoked.has(BOB.address)).toBe(true);
    await pending;

    friendRevocations = await reloaded();
    const next = restrictions();
    const otherAccount = friendRevocations(NETWORK, CAROL.address);
    const otherNetwork = friendRevocations('ae_uat', ALICE.address);
    await Promise.all([next.load(), otherAccount.load(), otherNetwork.load()]);
    expect(next.has(BOB.address)).toBe(true);
    expect(next.has(CAROL.address)).toBe(false);
    expect(otherAccount.has(BOB.address)).toBe(false);
    expect(otherNetwork.has(BOB.address)).toBe(false);
  });

  it('keeps the friend out while the restriction cannot be stored, and stores it later', async () => {
    const revoked = restrictions();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota exceeded');
    });
    await expect(revoked.confirm('unfollow', BOB.address)).rejects.toThrow('quota exceeded');
    expect(revoked.has(BOB.address)).toBe(true);
    await revoked.load();

    friendRevocations = await reloaded();
    await restrictions().load();
    expect(restrictions().has(BOB.address)).toBe(true);
  });

  describe('with another tab', () => {
    const key = `nearby:v1:revoked:${NETWORK}:${ALICE.address}`;
    /** What a write there looks like here. */
    const storedThere = (entries: [string, string, number][] | null) => {
      const newValue = entries && JSON.stringify(entries);
      if (newValue === null) localStorage.removeItem(key);
      else localStorage.setItem(key, newValue);
      window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    };

    it('takes an unfollow or block made there at once', async () => {
      const revoked = restrictions();
      const heard = vi.fn();
      revoked.subscribe(heard);
      storedThere([[BOB.address, 'revoked', Date.now()], [CAROL.address, 'recheck', Date.now()]]);
      expect(revoked.has(BOB.address)).toBe(true);
      // A refollow there needs a chain read here too.
      expect(revoked.has(CAROL.address)).toBe(true);
      expect(heard.mock.calls).toEqual([[BOB.address]]);

      window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'not json' }));
      expect(revoked.has(BOB.address)).toBe(true);
    });

    it('drops a restriction cleared there, and never writes it back', async () => {
      const revoked = restrictions();
      await revoked.confirm('unfollow', BOB.address);
      storedThere(null);
      expect(revoked.has(BOB.address)).toBe(false);

      await revoked.confirm('block', CAROL.address);
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual([
        [CAROL.address, 'revoked', expect.any(Number)],
      ]);
    });

    it('keeps a block this tab could not store yet', async () => {
      const revoked = restrictions();
      vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
        throw new Error('quota exceeded');
      });
      await expect(revoked.confirm('block', BOB.address)).rejects.toThrow('quota exceeded');
      storedThere([[CAROL.address, 'revoked', Date.now()]]);
      expect(revoked.has(BOB.address)).toBe(true);
      expect(revoked.has(CAROL.address)).toBe(true);
    });

    it('lets a lookup run on when the list stored there is the one held here', async () => {
      const revoked = restrictions();
      await revoked.confirm('unfollow', BOB.address);
      const lookup = revoked.check();
      storedThere(JSON.parse(localStorage.getItem(key)!));
      await expect(lookup.reconcile([], [], {})).resolves.toEqual([]);

      storedThere([]);
      await expect(lookup.reconcile([], [], {})).rejects.toThrow('Obsolete');
    });
  });

  it('rejects an old lookup even once the friend is confirmed again', async () => {
    const revoked = restrictions();
    const old = revoked.check();
    await revoked.confirm('unfollow', BOB.address);
    await revoked.confirm('follow', BOB.address);
    await revoked.check().reconcile([], [verified(BOB)], {});
    await expect(old.reconcile([], [verified(BOB)], {})).rejects.toThrow('Obsolete');
  });

  it('cannot clear a restriction from a lookup that outlived its account', async () => {
    const revoked = restrictions();
    await revoked.confirm('unfollow', BOB.address);
    await revoked.confirm('follow', BOB.address);
    let current = true;
    const check = revoked.check(() => current);
    current = false;
    await expect(check.reconcile([], [verified(BOB)], {})).rejects.toThrow('Obsolete');
    expect(revoked.has(BOB.address)).toBe(true);
  });

  it('needs new on-chain evidence after a block, even a refollow from another device', async () => {
    const revoked = restrictions();
    const verify = () => verifyFriends(
      ME,
      bobListed,
      chain,
      {},
      NOW * 1000,
      revoked.check(),
    );
    await revoked.confirm('block', BOB.address);
    await revoked.confirm('unblock', BOB.address);
    expect(await verify()).toEqual([]);
    chain.relationship.mockResolvedValueOnce({ ...MUTUAL, viewerFollowsTarget: false });
    expect(await verify()).toEqual([]);
    chain.nostrLink.mockRejectedValueOnce(new Error('chain down'));
    expect(await verify()).toEqual([]);
    expect(revoked.has(BOB.address)).toBe(true);
    expect(await verify()).toEqual([verified(BOB)]);
    expect(revoked.has(BOB.address)).toBe(false);
  });

  it('needs the old key gone and a fresh chain read after a follow here', async () => {
    const revoked = restrictions();
    await revoked.confirm('unfollow', BOB.address);
    await revoked.confirm('follow', BOB.address);
    const verify = (cache = {}) => verifyFriends(
      ME,
      bobListed,
      chain,
      cache,
      NOW * 1000,
      revoked.check(),
    );
    expect(await verify({ [BOB.address]: verified(BOB) })).toEqual([]);
    chain.relationship.mockRejectedValueOnce(new Error('chain down'));
    expect(await verify()).toEqual([]);
    expect(await verify()).toEqual([verified(BOB)]);
    expect(chain.relationship).toHaveBeenCalledTimes(3);
  });

  it('takes a friend back once the chain shows the follow a day after an unfollow', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const revoked = restrictions();
    const verify = () => verifyFriends(ME, bobListed, chain, {}, Date.now(), revoked.check());
    await revoked.confirm('unfollow', BOB.address);
    // A lagging read still shows the follow the unfollow ended.
    expect(await verify()).toEqual([]);
    vi.setSystemTime(Date.now() + REVOKED_FOR_MS - 1000);
    expect(await verify()).toEqual([]);
    expect(revoked.has(BOB.address)).toBe(true);

    // No read lags a day: this is a follow made again, e.g. on another device.
    vi.setSystemTime(Date.now() + 1000);
    expect(await verify()).toEqual([verified(BOB, Date.now())]);
    expect(revoked.has(BOB.address)).toBe(false);
  });
});
