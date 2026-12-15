// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { cutArea } from '../levels';
import type { SettingsPayload } from '../payloads';
import {
  type AreaCopy,
  cardArea,
  cutChanged,
  isFullRefresh,
  levelFor,
  nextSeq,
  shouldPublishArea,
  shouldRefreshSettings,
  withdrawn,
} from '../sharing';
import {
  BERLIN, BERLIN_FAR, FRIENDS, MUNICH, NOW,
} from './fixtures';

const HOUR = 3600;
/** A copy sent `age` seconds ago, from a round that sent every friend a card `refreshAge` ago. */
const copy = (area: AreaCopy['area'], age: number, refreshAge = age): AreaCopy => ({
  area,
  at: NOW - age,
  refreshedAt: NOW - refreshAge,
});
const settings = (extra: Partial<SettingsPayload> = {}): SettingsPayload => ({
  v: 1,
  seq: 1,
  enabled: true,
  default_level: 'country',
  levels: { [FRIENDS[0]]: 'neighborhood', [FRIENDS[1]]: 'off' },
  ...extra,
});

describe('sharing', () => {
  it('never repeats or reverses a seq', () => {
    expect(nextSeq(1000, 0)).toBe(1000);
    expect(nextSeq(1000, 1000)).toBe(1001);
    expect(nextSeq(1000, 5000)).toBe(5001);
  });

  it('publishes on a new area or once a full refresh is due', () => {
    expect(shouldPublishArea(BERLIN, null, NOW)).toBe(true);
    expect(shouldPublishArea(BERLIN, copy(BERLIN, 6 * HOUR - 1), NOW)).toBe(false);
    expect(shouldPublishArea(BERLIN, copy(BERLIN, 6 * HOUR), NOW)).toBe(true);
    expect(shouldPublishArea(BERLIN_FAR, copy(BERLIN, 60), NOW)).toBe(true);
    // A round an hour ago sent only changed cuts; the full one was six hours ago.
    expect(shouldPublishArea(BERLIN, copy(BERLIN, HOUR, 6 * HOUR), NOW)).toBe(true);
  });

  it('sends every friend a card once the last full refresh is six hours old', () => {
    expect(isFullRefresh(null, NOW)).toBe(true);
    expect(isFullRefresh(copy(BERLIN, 60, 6 * HOUR - 1), NOW)).toBe(false);
    expect(isFullRefresh(copy(BERLIN, 60, 6 * HOUR), NOW)).toBe(true);
  });

  it('sends a friend a card between full refreshes only when their cut changed', () => {
    expect(cutChanged(BERLIN_FAR, BERLIN, 'neighborhood')).toBe(true);
    expect(cutChanged(BERLIN_FAR, BERLIN, 'city')).toBe(false);
    expect(cutChanged(MUNICH, BERLIN, 'city')).toBe(true);
    expect(cutChanged(MUNICH, BERLIN, 'country')).toBe(false);
    expect(cutChanged(MUNICH, BERLIN, 'off')).toBe(false);
  });

  it('keeps a recent finer area when a coarse fix agrees with it', () => {
    const coarse = cutArea(BERLIN, 'city');
    expect(shouldPublishArea(coarse, copy(BERLIN, HOUR - 1), NOW)).toBe(false);
    expect(shouldPublishArea(coarse, copy(BERLIN, HOUR), NOW)).toBe(true);
    expect(shouldPublishArea(cutArea(MUNICH, 'city'), copy(BERLIN, 60), NOW)).toBe(true);
  });

  it('gives each friend only their level', () => {
    expect(cardArea(BERLIN, settings(), FRIENDS[0])).toEqual(BERLIN);
    expect(cardArea(BERLIN, settings(), FRIENDS[1])).toEqual({ level: 'off' });
    expect(cardArea(BERLIN, settings(), FRIENDS[2])).toEqual({ level: 'country', country: 'DE' });
    expect(levelFor(settings({ enabled: false }), FRIENDS[0])).toBe('off');
  });

  it('withdraws cards from friends a change switched off', () => {
    const friends = FRIENDS.slice(0, 3);
    expect(withdrawn(settings(), settings({ enabled: false }), friends)).toEqual([
      FRIENDS[0],
      FRIENDS[2],
    ]);
    expect(withdrawn(settings(), settings({ default_level: 'city' }), friends)).toEqual([]);
    expect(withdrawn(null, settings(), friends)).toEqual([]);
  });

  it('sends settings again a day after they were last sent, well before their wrap expires', () => {
    expect(shouldRefreshSettings(null, NOW)).toBe(true);
    expect(shouldRefreshSettings(NOW - 86400 + 1, NOW)).toBe(false);
    expect(shouldRefreshSettings(NOW - 86400, NOW)).toBe(true);
  });
});
