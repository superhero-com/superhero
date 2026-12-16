// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { INITIAL_STATE } from '../engine';
import type { CardPayload } from '../protocol';
import {
  BERLIN, BERLIN_FAR, MUNICH, NOW,
} from '../protocol/__tests__/fixtures';
import type { NearbySnapshot } from '../service';
import { currentSettings, friendRows, nearbyRows } from '../view';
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

describe('friendRows', () => {
  it('puts the closest friends first, then sorts by name', () => {
    expect(friendRows(snapshot(true), NOW)).toEqual([
      {
        address: BOB.address, name: 'bob.chain', level: 'city', override: null, match: 'city',
      },
      {
        address: CAROL.address, name: null, level: 'off', override: 'off', match: 'none',
      },
      {
        address: ALICE.address, name: 'alice.chain', level: 'city', override: null, match: 'none',
      },
    ]);
  });

  it('matches a friend no finer than the level we share with them, as notifications do', () => {
    const rows = friendRows(snapshot(true), NOW, {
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
    const rows = friendRows(snapshot(false), NOW);
    expect(rows.map((row) => row.match)).toEqual(['none', 'none', 'none']);
    expect(rows.find((row) => row.address === CAROL.address)?.level).toBe('off');
  });

  it('drops a match once the card has expired', () => {
    const rows = friendRows(snapshot(true), NOW + 3600);
    expect(rows.every((row) => row.match === 'none')).toBe(true);
  });

  it('shows the settings of a change still being saved', () => {
    const rows = friendRows(snapshot(true), NOW, {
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
    const rows = friendRows(snapshot(true), NOW, {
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
