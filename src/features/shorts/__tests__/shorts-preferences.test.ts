import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { Provider } from 'jotai';
import { useContentSettings } from '@/hooks/useContentSettings';
import { act, renderHook } from '@testing-library/react';
import {
  defaultPreferences, positionShorts, rankShorts, useShortsPreferences,
} from '../shorts-preferences';
import type { Short } from '../types';

const make = (id: string, creator: string, topic = 'Art', createdAt = 100) => ({
  id, creator, topic, createdAt, status: 'active', language: 'en', likes: 0,
} as Short);
describe('local Shorts discovery', () => {
  it('restores chronology on Undo in Recent without restarting the active video', () => {
    const ranked = [make('new', 'a', 'Art', 3), make('current', 'a', 'Art', 2), make('old', 'b', 'Art', 1)];
    const restored = positionShorts(ranked, ['current', 'old'], 'current', 'recent');
    expect(restored.feed).toEqual(ranked);
    expect(restored.index).toBe(1);
    expect(positionShorts(ranked.slice(1), ['new', 'current', 'old'], 'new', 'recent').index).toBe(0);
  });
  it('drops the legacy measurement flag without discarding saved discovery preferences', () => {
    localStorage.setItem('superhero.shorts.preferences.v1', JSON.stringify({ measured: false, topics: ['Art'], saved: ['clip'] }));
    const { result } = renderHook(useShortsPreferences);
    expect(result.current.preferences).not.toHaveProperty('measured');
    expect(result.current.preferences.topics).toEqual(['Art']);
    expect(JSON.parse(localStorage.getItem('superhero.shorts.preferences.v1') || '{}').saved).toEqual(['clip']);
    act(() => result.current.update({ language: 'en' }));
    expect(JSON.parse(localStorage.getItem('superhero.shorts.preferences.v1')!)).not.toHaveProperty('measured');
    localStorage.clear();
  });
  it('filters eligibility, blocks and hidden videos before interest ranking', () => {
    const clips = [make('a', 'blocked'), { ...make('b', 'ok'), status: 'expired' }, make('c', 'ok'), make('d', 'ok', 'Nature')];
    expect(rankShorts(clips, {
      ...defaultPreferences, blocked: ['blocked'], hidden: ['c'], topics: ['Nature'],
    }).map((s) => s.id)).toEqual(['d']);
  });
  it('keeps Recent chronological and diversifies For You without payment influence', () => {
    const clips = [make('a', 'one', 'Art', 300), make('b', 'one', 'Art', 200), make('c', 'two', 'Art', 100)];
    expect(rankShorts(clips, defaultPreferences).map((s) => s.id)).toEqual(['a', 'c', 'b']);
    expect(rankShorts(clips, { ...defaultPreferences, mode: 'recent' }).map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(rankShorts(clips.map((s) => ({ ...s, likes: s.id === 'c' ? 9999 : 0 })), defaultPreferences).map((s) => s.id)).toEqual(['a', 'c', 'b']);
    expect(clips).toHaveLength(3);
  });
  it('honors contract follows independently of local preferences and language', () => {
    const clips = [make('a', 'one'), make('b', 'two'), { ...make('c', 'two'), language: 'fr' }];
    expect(rankShorts(clips, {
      ...defaultPreferences, mode: 'following', language: 'en',
    }, 'All', ['two']).map((s) => s.id)).toEqual(['b']);
  });
  it('uses recent watch quality only in For You while keeping interests stronger and a place for new videos', () => {
    const now = 10 * 86400000;
    const clips = [
      { ...make('skip', 'one', 'Art', now), engagement: { score: 0.2 } },
      { ...make('complete', 'two', 'Art', now), engagement: { score: 0.8 } },
      { ...make('interest', 'three', 'Nature', now - 86400000), engagement: { score: 0.2 } },
    ];
    expect(rankShorts(clips, defaultPreferences, 'All', [], now)[0].id).toBe('complete');
    expect(rankShorts(clips, { ...defaultPreferences, topics: ['Nature'] }, 'All', [], now)[0].id).toBe('interest');
    expect(rankShorts(clips, { ...defaultPreferences, mode: 'recent' }, 'All', [], now)[0].id).toBe('skip');
    expect(rankShorts([
      { ...make('old', 'one', 'Art', now - 90 * 86400000), engagement: { score: 0.8 } },
      make('new', 'two', 'Art', now),
    ], defaultPreferences, 'All', [], now)[0].id).toBe('new');
  });
  it('ignores legacy browser follows and never saves them again or changes real follows on reset', () => {
    localStorage.setItem('superhero.shorts.preferences.v1', JSON.stringify({ followed: ['legacy'], saved: ['clip'], mode: 'following' }));
    const { result } = renderHook(useShortsPreferences);
    expect(result.current.preferences).not.toHaveProperty('followed');
    expect(JSON.parse(localStorage.getItem('superhero.shorts.preferences.v1') || '{}').saved).toEqual(['clip']);
    expect(rankShorts([make('clip', 'legacy')], result.current.preferences)).toEqual([]);
    act(() => result.current.update(defaultPreferences));
    expect(JSON.parse(localStorage.getItem('superhero.shorts.preferences.v1')!)).not.toHaveProperty('followed');
    expect(rankShorts([make('clip', 'real')], { ...result.current.preferences, mode: 'following' }, 'All', ['real'])).toHaveLength(1);
    localStorage.clear();
  });
});

it('persists quality modes and migrates older or invalid preference records to Auto', () => {
  localStorage.setItem('superhero.shorts.preferences.v1', JSON.stringify({ quality: 'unsupported' }));
  const first = renderHook(() => useShortsPreferences());
  expect(first.result.current.preferences.quality).toBe('auto');
  act(() => first.result.current.update({ quality: 'data-saver' }));
  first.unmount();
  const restored = renderHook(() => useShortsPreferences());
  expect(restored.result.current.preferences.quality).toBe('data-saver');
  restored.unmount(); localStorage.clear();
});

it('falls back from the retired saved feed and preserves bookmarks when preferences change', () => {
  localStorage.setItem('superhero.shorts.preferences.v1', JSON.stringify({ mode: 'saved', saved: ['old-short'] }));
  const { result } = renderHook(useShortsPreferences);
  expect(result.current.preferences.mode).toBe('for-you');
  act(() => result.current.update({ mode: 'recent', topics: ['Art'] }));
  expect(JSON.parse(localStorage.getItem('superhero.shorts.preferences.v1') || '{}')).toMatchObject({ saved: ['old-short'], mode: 'recent', topics: ['Art'] });
});

describe('Shared content settings in Shorts', () => {
  const key = 'superhero.shorts.preferences.v1';
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('honors shared choices, then local overrides until the next shared save', () => {
    localStorage.setItem(key, JSON.stringify({
      language: 'es', mode: 'following', hidden: ['skip'], blocked: ['muted'], topics: ['Art'],
    }));
    const reader = () => renderHook(() => ({
      settings: useContentSettings(), shorts: useShortsPreferences(),
    }), { wrapper: Provider });
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    const first = reader();
    expect(first.result.current.shorts.preferences).toMatchObject({
      mode: 'following', language: 'es',
    });
    act(() => first.result.current.settings.save({
      language: 'ru', order: 'latest', weights: { tipsCount: 'high', reads: 'low' },
    }));
    expect(first.result.current.shorts.preferences).toMatchObject({
      mode: 'recent',
      language: 'ru',
      includeUntagged: true,
      topics: ['Art'],
      hidden: ['skip'],
      blocked: ['muted'],
    });
    expect(first.result.current.shorts.preferences.weights).toEqual({ reads: 'low' });
    act(() => first.result.current.shorts.update({ language: 'de' }));
    expect(first.result.current.shorts.preferences.mode).toBe('recent');
    act(() => first.result.current.shorts.update({ mode: 'following' }));
    first.unmount();
    const second = reader();
    expect(second.result.current.shorts.preferences).toMatchObject({
      mode: 'following', language: 'de', includeUntagged: false,
    });
    vi.setSystemTime(2000);
    act(() => second.result.current.settings.save({
      language: 'all', order: 'popular', weights: {},
    }));
    expect(second.result.current.shorts.preferences).toMatchObject({
      mode: 'for-you', language: 'all', includeUntagged: false,
    });
  });

  it('prefers the selected language, admits unlabeled clips and keeps Recent chronological', () => {
    const clips = [
      { ...make('unknown', 'one', 'Art', 200), language: 'und' },
      { ...make('missing', 'two', 'Art', 300), language: undefined },
      { ...make('match', 'three'), language: 'zh' },
      make('unrelated', 'four'),
    ];
    const prefs = { ...defaultPreferences, language: 'zh', includeUntagged: true };
    expect(rankShorts(clips, prefs).map((s) => s.id)).toEqual(['match', 'missing', 'unknown']);
    expect(rankShorts(clips, { ...prefs, mode: 'recent' }).map((s) => s.id))
      .toEqual(['missing', 'unknown', 'match']);
    expect(rankShorts(clips, { ...prefs, language: 'ru' }).map((s) => s.id))
      .toEqual(['missing', 'unknown']);
    expect(rankShorts(clips, { ...prefs, includeUntagged: false }).map((s) => s.id))
      .toEqual(['match']);
  });

  it('uses measured watch quality and views only to adjust For You', () => {
    const now = 10 * 86400000;
    const clips = [
      { ...make('new', 'one', 'Art', now), engagement: { score: 0.5 }, views: 2 },
      { ...make('watched', 'two', 'Art', now - 3 * 86400000), engagement: { score: 0.72 }, views: 40 },
    ];
    const custom = { ...defaultPreferences, weights: { reads: 'high' as const } };
    expect(rankShorts(clips, defaultPreferences, 'All', [], now)[0].id).toBe('new');
    expect(rankShorts(clips, custom, 'All', [], now)[0].id).toBe('watched');
    expect(rankShorts(clips, {
      ...defaultPreferences, weights: { contentQuality: 'high' },
    }, 'All', [], now)[0].id).toBe('watched');
    expect(rankShorts(clips, { ...custom, mode: 'recent' }, 'All', [], now)[0].id).toBe('new');
    expect(rankShorts(clips, {
      ...custom, mode: 'following',
    }, 'All', ['one', 'two'], now)[0].id).toBe('new');
  });
});
