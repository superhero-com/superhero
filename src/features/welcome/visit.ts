import { atomWithStorage, createJSONStorage } from 'jotai/utils';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';

export const WELCOME_SEEN = 'sh:welcome:v1';
export const topics = ['MUSIC', 'ART', 'TECH', 'GAMING', 'SCIENCE'];
const storage = createJSONStorage<string[]>(() => safeLocalStringStorage);

/** Starter interests and explicit community follows drive the same local feed. */
export function topicName(value: unknown) {
  if (typeof value !== 'string') return '';
  const tag = value.trim().replace(/^#/, '').toUpperCase();
  return /^[\p{L}\p{M}\p{N}-]{1,64}$/u.test(tag) ? tag : '';
}

export const interestsAtom = atomWithStorage<string[]>('sh:interests:v1', [], {
  ...storage,
  getItem(key, fallback) {
    const items = storage.getItem(key, fallback);
    return Array.isArray(items) ? [...new Set(items.map(topicName).filter(Boolean))] : fallback;
  },
}, { getOnInit: true });
