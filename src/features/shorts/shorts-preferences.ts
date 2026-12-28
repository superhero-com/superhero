import { useState } from 'react';
import { useContentSettings, type PopularWeights } from '@/hooks/useContentSettings';
import type { Short } from './types';
import { isShortsQuality, type ShortsQuality } from './shorts-quality';

export type FeedMode = 'for-you' | 'following' | 'recent';
export interface Preferences {
  quality: ShortsQuality;
  mode: FeedMode; topics: string[]; language: string;
  blocked: string[]; hidden: string[];
}
// Revision stamps let a choice made in Discover override a shared setting
// until the next save in Settings. Other changes (e.g. quality) leave it alone.
type LocalPreferences = Preferences & { languageRevision?: number; modeRevision?: number };
type DiscoveryPreferences = Preferences & {
  includeUntagged?: boolean;
  weights?: Pick<PopularWeights, 'contentQuality' | 'reads'>;
};
export const defaultPreferences: Preferences = {
  quality: 'auto', mode: 'for-you', topics: [], language: 'all', blocked: [], hidden: [],
};
const key = 'superhero.shorts.preferences.v1';
const languageOf = (short: Short) => short.language || 'und';
const viewCount = (short: Short) => (Number.isFinite(short.views) ? Math.max(0, short.views) : 0);
const watchQuality = ({ engagement }: Short) => (engagement && Number.isFinite(engagement.score)
  ? Math.max(0, Math.min(1, engagement.score)) : 0.5);

export function rankShorts(
  feed: Short[],
  prefs: DiscoveryPreferences,
  topic = 'All',
  followed: readonly string[] = [],
  now = Date.now(),
): Short[] {
  const eligible = feed.filter((s) => s.status === 'active' && !prefs.blocked.includes(s.creator)
    && !prefs.hidden.includes(s.id) && (prefs.language === 'all' || languageOf(s) === prefs.language
      || (prefs.includeUntagged && languageOf(s) === 'und'))
    && (prefs.mode !== 'following' || followed.includes(s.creator)));
  const newest = (a: Short, b: Short) => (b.createdAt || 0) - (a.createdAt || 0);
  if (prefs.mode === 'recent') return eligible.sort(newest);

  // Default ranking is unchanged. View preference can nudge a clip by at most
  // half the freshness bonus. Payments and wallet balances never enter ranking.
  const { contentQuality = 'med', reads = 'med' } = prefs.weights || {};
  const qualityFactor = { low: 0.5, med: 1, high: 1.25 }[contentQuality];
  const viewFactor = { low: -0.25, med: 0, high: 0.25 }[reads];
  const peak = viewFactor
    ? Math.log1p(eligible.reduce((max, s) => Math.max(max, viewCount(s)), 0)) : 0;
  const score = (s: Short) => (prefs.mode === 'for-you'
    ? (prefs.topics.includes(s.topic) ? 4 : 0) + (followed.includes(s.creator) ? 2 : 0)
      + qualityFactor * watchQuality(s)
      + (peak ? viewFactor * (Math.log1p(viewCount(s)) / peak) : 0)
      + 0.5 / (1 + Math.max(0, now - (s.createdAt || 0)) / (3 * 86400000)) : 0)
    + (topic !== 'All' && s.topic === topic ? 8 : 0);
  const preferred = (s: Short) => (
    prefs.includeUntagged && languageOf(s) === prefs.language ? 1 : 0
  );
  const sorted = eligible.sort((a, b) => (
    preferred(b) - preferred(a) || score(b) - score(a) || newest(a, b) || a.id.localeCompare(b.id)
  ));
  const diverse: Short[] = [];
  while (sorted.length) {
    const next = sorted.findIndex((s) => s.creator !== diverse[diverse.length - 1]?.creator);
    diverse.push(sorted.splice(Math.max(0, next), 1)[0]);
  }
  return diverse;
}
/** Keep the watched prefix and next swipe stable. The ranked list owns
 * eligibility and metadata, including removals and fresh engagement counts. */
export function positionShorts(
  ranked: Short[],
  previous: string[],
  active: string,
  mode?: FeedMode,
) {
  const current = previous.indexOf(active);
  const fresh = new Map(ranked.map((item) => [item.id, item]));
  const anchor = current < 0 ? active : previous.slice(current).find((id) => fresh.has(id))
    || previous.slice(0, current).reverse().find((id) => fresh.has(id));
  // Undo in Recent restores the original timestamp order, keeping the same player.
  if (mode === 'recent') return { feed: ranked, index: Math.max(0, ranked.findIndex((item) => item.id === anchor)) };
  const through = anchor ? previous.indexOf(anchor) : -1;
  const prefix = through < 0 ? [] : previous.slice(0, through + 2).flatMap((id) => {
    const item = fresh.get(id);
    fresh.delete(id);
    return item ? [item] : [];
  });
  const feed = [...prefix, ...fresh.values()];
  return { feed, index: Math.max(0, feed.findIndex((item) => item.id === anchor)) };
}

export function useShortsPreferences() {
  const {
    language, order, weights, revision,
  } = useContentSettings();
  const [local, set] = useState<LocalPreferences>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      return {
        ...defaultPreferences,
        quality: isShortsQuality(saved.quality) ? saved.quality : 'auto',
        ...Object.fromEntries(['topics', 'blocked', 'hidden'].map((field) => [field, Array.isArray(saved[field]) ? saved[field].filter((s: unknown) => typeof s === 'string').slice(0, 1000) : []])),
        mode: ['for-you', 'following', 'recent'].includes(saved.mode) ? saved.mode : 'for-you',
        language: typeof saved.language === 'string' ? saved.language : 'all',
        languageRevision: typeof saved.languageRevision === 'number' ? saved.languageRevision : undefined,
        modeRevision: typeof saved.modeRevision === 'number' ? saved.modeRevision : undefined,
      };
    } catch { return defaultPreferences; }
  });
  const inheritLanguage = language !== undefined && local.languageRevision !== revision;
  const sharedMode = order === 'latest' ? 'recent' : 'for-you';
  const preferences: DiscoveryPreferences = {
    ...local,
    mode: order && local.modeRevision !== revision ? sharedMode : local.mode,
    language: inheritLanguage ? language : local.language,
    includeUntagged: inheritLanguage && language !== 'all',
    weights: { contentQuality: weights.contentQuality, reads: weights.reads },
  };
  const update = (patch: Partial<Preferences>) => set((previous) => {
    const next = { ...previous, ...patch };
    if (patch.mode !== undefined) next.modeRevision = revision;
    if (patch.language !== undefined) next.languageRevision = revision;
    try {
      // Retain legacy bookmark data without exposing it as a feed or control.
      const legacy = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.setItem(key, JSON.stringify({
        ...(Array.isArray(legacy?.saved) ? { saved: legacy.saved } : {}),
        ...next,
      }));
    } catch { /* This session still works when storage is unavailable. */ }
    return next;
  });
  const toggle = (field: 'topics', value: string) => update({
    [field]: preferences[field].includes(value)
      ? preferences[field].filter((v) => v !== value)
      : [...preferences[field], value].slice(-1000),
  });
  return { preferences, update, toggle };
}
