import { atom, useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';

// A device preference. Never infer consent from visiting a link or from wallet state.
const saved = atomWithStorage('superhero.experimental-dex.v1', false, undefined, { getOnInit: true });
const experimentalDex = atom(
  (get) => get(saved) === true,
  (_get, set, enabled: boolean) => {
    try { set(saved, enabled); } catch { /* Keep the session value if storage is blocked. */ }
  },
);

export function useExperimentalDex() {
  return useAtom(experimentalDex);
}

export const isDexPath = (path: string) => /^\/(defi|swap|pool|explore)(?:\/|$)/i.test(path);
