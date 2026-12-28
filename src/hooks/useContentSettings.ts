import { useCallback, useMemo } from 'react';
import { atom, useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { usePostLanguageFilter, type PostLanguageFilter } from './usePostLanguageFilter';

export const weightKeys = [
  'comments', 'reads', 'contentQuality', 'trendingBoost',
  'interactionsPerHour', 'tipsCount', 'uniqueTippers', 'tipsAmountAE',
] as const;
export type WeightKey = typeof weightKeys[number];
export type WeightValue = 'low' | 'med' | 'high';
export type PopularWeights = Partial<Record<WeightKey, WeightValue>>;
export type ContentOrder = 'popular' | 'latest';
export interface ContentSettings {
  language?: PostLanguageFilter;
  order?: ContentOrder;
  weights: PopularWeights;
}

type Ranking = Pick<ContentSettings, 'order' | 'weights'> & { revision: number };
const rankingAtom = atomWithStorage<Ranking>('superhero.content-settings.v1', { weights: {}, revision: 0 }, undefined, { getOnInit: true });
export const contentSettingsOpenAtom = atom(false);

// Only send supported ranking options to the API. Medium is the server default.
function readRanking(saved: Ranking): Ranking {
  const weights: PopularWeights = {};
  weightKeys.forEach((key) => {
    const value = saved?.weights?.[key];
    if (value === 'low' || value === 'high') weights[key] = value;
  });
  return {
    order: saved?.order === 'latest' || saved?.order === 'popular' ? saved.order : undefined,
    weights,
    revision: Number.isSafeInteger(saved?.revision) ? saved.revision : 0,
  };
}

/** No explicit choice means each surface keeps its original defaults. */
export function useContentSettings() {
  const { explicitFilter, setFilter, resetFilter } = usePostLanguageFilter();
  const [saved, setSaved] = useAtom(rankingAtom);
  const ranking = useMemo(() => readRanking(saved), [saved]);

  const save = useCallback(({ language, order, weights }: ContentSettings) => {
    if (language) setFilter(language);
    else resetFilter();
    const next = readRanking({ order, weights, revision: Date.now() });
    // The atom updates before its storage write, so private browsing still works.
    try { setSaved(next); } catch { /* Storage unavailable. */ }
  }, [setFilter, resetFilter, setSaved]);

  const setLanguage = useCallback((language: PostLanguageFilter) => {
    save({ ...ranking, language });
  }, [ranking, save]);

  return {
    ...ranking, language: explicitFilter, setLanguage, save,
  };
}
