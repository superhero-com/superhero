// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  applyNotified, isNewer, matchFor, matchLevel, NO_EPISODE, stepEpisode,
} from '../match';
import { cutArea, LEVELS, rank } from '../levels';
import type { CardPayload } from '../payloads';
import {
  ACROSS_EDGE, BERLIN, BERLIN_FAR, FRIENDS, MUNICH, NOW, PARIS,
} from './fixtures';

const HOUR = 3600;
const card = (area = BERLIN, seq = NOW * 1000): CardPayload => ({
  v: 1,
  seq,
  valid_until: NOW + 12 * HOUR,
  ...area,
});
const own = (area = BERLIN, age = 60) => ({ area, at: NOW - age });

describe('matching', () => {
  it('finds the finest shared level', () => {
    expect(matchLevel(own(), card(ACROSS_EDGE), NOW)).toBe('neighborhood');
    expect(matchLevel(own(), card(BERLIN_FAR), NOW)).toBe('city');
    expect(matchLevel(own(), card(MUNICH), NOW)).toBe('country');
    expect(matchLevel(own(), card(PARIS), NOW)).toBe('none');
  });

  it('never goes finer than either side shares', () => {
    expect(matchLevel(own(), card(cutArea(BERLIN, 'city')), NOW)).toBe('city');
    expect(matchLevel(own(cutArea(BERLIN, 'country')), card(), NOW)).toBe('country');
    expect(matchLevel(own(), card(cutArea(BERLIN, 'off')), NOW)).toBe('none');
  });

  it('ignores a stale own area', () => {
    expect(matchLevel(own(BERLIN, 12 * HOUR - 1), card(), NOW)).toBe('neighborhood');
    expect(matchLevel(own(BERLIN, 12 * HOUR), card(), NOW)).toBe('none');
  });

  it('matches no finer than the level we share with that friend', () => {
    expect(matchFor(own(), card(), 'neighborhood', NOW)).toBe('neighborhood');
    expect(matchFor(own(), card(), 'city', NOW)).toBe('city');
    expect(matchFor(own(), card(), 'country', NOW)).toBe('country');
    expect(matchFor(own(), card(), 'off', NOW)).toBe('none');
    expect(matchFor(null, card(), 'country', NOW)).toBe('none');
  });

  it('cuts our area rather than capping the match, so a border still separates', () => {
    const acrossBorder = { ...ACROSS_EDGE, country: 'PL' };
    expect(matchFor(own(), card(acrossBorder), 'neighborhood', NOW)).toBe('neighborhood');
    // Cells match across a border; only the country differs.
    expect(matchFor(own(), card(acrossBorder), 'city', NOW)).toBe('city');
    expect(matchFor(own(), card(acrossBorder), 'country', NOW)).toBe('none');
  });

  it('never matches finer than either side shares, for any pair of levels', () => {
    LEVELS.forEach((ours) => LEVELS.forEach((theirs) => {
      const match = matchFor(own(), card(cutArea(BERLIN, theirs)), ours, NOW);
      expect(rank(match)).toBeLessThanOrEqual(Math.min(rank(ours), rank(theirs)));
      expect(match).toBe(
        matchFor(own(cutArea(BERLIN, ours)), card(cutArea(BERLIN, theirs)), 'neighborhood', NOW),
      );
    }));
  });

  it('keeps only cards newer than the stored one', () => {
    expect(isNewer(card(), undefined)).toBe(true);
    expect(isNewer(card(BERLIN, NOW * 1000), card(BERLIN, NOW * 1000))).toBe(false);
    expect(isNewer(card(BERLIN, NOW * 1000 + 1), card())).toBe(true);
  });
});

describe('episodes', () => {
  it('notifies on start and on finer matches only', () => {
    let state = stepEpisode(NO_EPISODE, 'city', NOW);
    expect(state.notify).toBe(true);
    state = stepEpisode(state.episode, 'country', NOW + HOUR);
    expect(state.notify).toBe(false);
    state = stepEpisode(state.episode, 'city', NOW + 2 * HOUR);
    expect(state.notify).toBe(false);
    state = stepEpisode(state.episode, 'neighborhood', NOW + 3 * HOUR);
    expect(state.notify).toBe(true);
  });

  it('starts over after a day without matches', () => {
    const first = stepEpisode(NO_EPISODE, 'city', NOW).episode;
    expect(stepEpisode(first, 'city', NOW + 24 * HOUR - 1).notify).toBe(false);
    expect(stepEpisode(first, 'city', NOW + 24 * HOUR).notify).toBe(true);
  });

  it('stays quiet for what another device already showed', () => {
    const record = {
      v: 1,
      seq: NOW * 1000,
      friend: FRIENDS[0],
      card_seq: 1,
      level: 'city' as const,
    };
    const episode = applyNotified(NO_EPISODE, record);
    expect(stepEpisode(episode, 'city', NOW + 60).notify).toBe(false);
    expect(stepEpisode(episode, 'neighborhood', NOW + 60).notify).toBe(true);
  });

  it('ignores a record from an earlier episode', () => {
    const current = stepEpisode(NO_EPISODE, 'country', NOW).episode;
    const old = {
      v: 1,
      seq: (NOW - 30 * HOUR) * 1000,
      friend: FRIENDS[0],
      card_seq: 1,
      level: 'neighborhood' as const,
    };
    expect(applyNotified(current, old)).toEqual(current);
  });
});
