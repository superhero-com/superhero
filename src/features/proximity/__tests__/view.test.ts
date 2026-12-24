// @vitest-environment node
import {
  describe, expect, it, vi,
} from 'vitest';

import { INITIAL_STATE } from '../engine';
import type { CardPayload } from '../protocol';
import {
  BERLIN, BERLIN_FAR, MUNICH, NOW,
} from '../protocol/__tests__/fixtures';
import type { NearbySnapshot } from '../service';
import {
  canSeeRows, currentSettings, customRows, friendLevelGroups, friendRows, nearbyNow, nearbyRows,
} from '../view';
import {
  ALICE, BOB, CAROL, verified,
} from './helpers';

const card = (area: typeof BERLIN): CardPayload => ({
  ...area,
  v: 1,
  seq: NOW * 1000,
  valid_until: NOW + 3600,
});

function snapshot(enabled: boolean): NearbySnapshot {
  return {
    syncedAt: NOW,
    pending: 0,
    friends: {
      [ALICE.address]: { ...verified(ALICE), name: 'alice.chain' },
      [BOB.address]: { ...verified(BOB), name: 'bob.chain' },
      [CAROL.address]: { ...verified(CAROL), name: null },
    },
    state: {
      ...INITIAL_STATE,
      settings: {
        v: 1,
        seq: NOW * 1000,
        enabled,
        default_level: 'city',
        levels: { [CAROL.address]: 'off' },
      },
      own: {
        area: BERLIN, at: NOW, seq: NOW * 1000, refreshedAt: NOW,
      },
      cards: { [BOB.keys.pubkey]: card(BERLIN_FAR), [CAROL.keys.pubkey]: card(MUNICH) },
    },
  };
}

/** Our area from this session's fix. */
const HERE = { area: BERLIN, at: NOW };

describe('friendRows', () => {
  it('puts the closest friends first, then sorts by name', () => {
    expect(friendRows(snapshot(true), NOW, HERE)).toEqual([
      {
        address: BOB.address,
        pubkey: BOB.keys.pubkey,
        name: 'bob.chain',
        level: 'city',
        override: null,
        match: 'city',
      },
      {
        address: CAROL.address,
        pubkey: CAROL.keys.pubkey,
        name: null,
        level: 'off',
        override: 'off',
        match: 'none',
      },
      {
        address: ALICE.address,
        pubkey: ALICE.keys.pubkey,
        name: 'alice.chain',
        level: 'city',
        override: null,
        match: 'none',
      },
    ]);
  });

  it('matches against the area it is given, never the stored one', () => {
    const bob = (own: typeof HERE | null) => (
      friendRows(snapshot(true), NOW, own).find((row) => row.address === BOB.address)?.match
    );
    expect(bob(null)).toBe('none');
    expect(bob({ area: MUNICH, at: NOW })).toBe('country');
  });

  it('shows no name that only repeats an address', () => {
    const named = snapshot(true);
    named.friends[BOB.address] = { ...named.friends[BOB.address], name: BOB.address };
    const rows = friendRows(named, NOW, HERE);
    expect(rows.find((row) => row.address === BOB.address)?.name).toBeNull();
  });

  it('matches a friend no finer than the level we share with them, as notifications do', () => {
    const rows = friendRows(snapshot(true), NOW, HERE, {
      enabled: true,
      default_level: 'city',
      levels: { [BOB.address]: 'country', [CAROL.address]: 'neighborhood' },
    });
    expect(Object.fromEntries(rows.map((row) => [row.address, row.match]))).toEqual({
      [ALICE.address]: 'none',
      [BOB.address]: 'country',
      [CAROL.address]: 'country',
    });
  });

  it('shows nobody nearby while sharing is off, but keeps the levels', () => {
    const rows = friendRows(snapshot(false), NOW, HERE);
    expect(rows.map((row) => row.match)).toEqual(['none', 'none', 'none']);
    expect(rows.find((row) => row.address === CAROL.address)?.level).toBe('off');
  });

  it('drops a match once the card has expired', () => {
    const rows = friendRows(snapshot(true), NOW + 3600, HERE);
    expect(rows.every((row) => row.match === 'none')).toBe(true);
  });

  it('shows the settings of a change still being saved', () => {
    const rows = friendRows(snapshot(true), NOW, HERE, {
      enabled: false,
      default_level: 'neighborhood',
      levels: { [ALICE.address]: 'country' },
    });
    expect(rows.map((row) => row.match)).toEqual(['none', 'none', 'none']);
    const levels = Object.fromEntries(rows.map((row) => [row.address, [row.level, row.override]]));
    expect(levels).toEqual({
      [ALICE.address]: ['country', 'country'],
      [BOB.address]: ['neighborhood', null],
      [CAROL.address]: ['neighborhood', null],
    });
  });
});

describe('nearbyRows', () => {
  it('keeps only the friends nearby and says where they are', () => {
    const rows = friendRows(snapshot(true), NOW, HERE, {
      enabled: true,
      default_level: 'city',
      levels: { [CAROL.address]: 'country' },
    });
    expect(nearbyRows(rows)).toEqual([
      expect.objectContaining({ address: BOB.address, match: 'city', place: 'In your city' }),
      expect.objectContaining({
        address: CAROL.address,
        match: 'country',
        place: 'In your country',
      }),
    ]);
  });
});

describe('nearbyNow', () => {
  it('matches by the stored settings at the current time', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW * 1000 });
    try {
      expect(nearbyNow(snapshot(true), HERE).map((row) => row.address)).toEqual([BOB.address]);
      vi.setSystemTime((NOW + 3600) * 1000);
      expect(nearbyNow(snapshot(true), HERE)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('friend lists', () => {
  const rows = friendRows(snapshot(true), NOW, HERE, {
    enabled: true,
    default_level: 'city',
    levels: { [CAROL.address]: 'off', [ALICE.address]: 'country' },
  });
  const addresses = (list: typeof rows) => list.map((row) => row.address);

  it('counts who gets an area, and lists the levels of their own by name', () => {
    expect(addresses(canSeeRows(rows)).sort()).toEqual([ALICE.address, BOB.address].sort());
    expect(addresses(customRows(rows))).toEqual([CAROL.address, ALICE.address]);
  });

  it('splits the friends by whether they follow the default, searching name and address', () => {
    const groups = friendLevelGroups(rows, '');
    expect(addresses(groups.changed)).toEqual([CAROL.address, ALICE.address]);
    expect(addresses(groups.same)).toEqual([BOB.address]);

    expect(friendLevelGroups(rows, ' BOB ').changed).toEqual([]);
    expect(addresses(friendLevelGroups(rows, ' BOB ').same)).toEqual([BOB.address]);
    expect(addresses(friendLevelGroups(rows, CAROL.address.toLowerCase()).changed))
      .toEqual([CAROL.address]);
  });
});

describe('currentSettings', () => {
  it('starts from the preset until a device saved settings', () => {
    expect(currentSettings(null)).toEqual({ enabled: false, default_level: 'country', levels: {} });
    expect(currentSettings(snapshot(true))).toEqual({
      enabled: true,
      default_level: 'city',
      levels: { [CAROL.address]: 'off' },
    });
  });
});
