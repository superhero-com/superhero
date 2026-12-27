import { atomWithStorage, createJSONStorage } from 'jotai/utils';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';

export const WELCOME_SEEN = 'sh:welcome:v1';
export const topics = ['MUSIC', 'ART', 'TECH', 'GAMING', 'SCIENCE'] as const;
const storage = createJSONStorage<string[]>(() => safeLocalStringStorage);

export const interestsAtom = atomWithStorage<string[]>('sh:interests:v1', [], {
  ...storage,
  getItem(key, fallback) {
    const items = storage.getItem(key, fallback);
    return Array.isArray(items) ? topics.filter((tag) => items.includes(tag)) : fallback;
  },
}, { getOnInit: true });
