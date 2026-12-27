import { atomWithStorage, createJSONStorage } from 'jotai/utils';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';

export const WELCOME_SEEN = 'sh:welcome:v1';
export const topics = ['MUSIC', 'ART', 'TECH', 'GAMING', 'SCIENCE'];
const storage = createJSONStorage<string[]>(() => safeLocalStringStorage);
const legacy = createJSONStorage<unknown[]>(() => safeLocalStringStorage);

/** Old community links can contain spaces. Never pass paths or combined filters to the feed. */
export function topicName(value: unknown) {
  if (typeof value !== 'string') return '';
  const tag = value.trim().replace(/^#/, '').toUpperCase();
  return /^[\p{L}\p{M}\p{N}_ -]{1,64}$/u.test(tag) ? tag : '';
}

function previousCommunities() {
  const interests = legacy.getItem('sh:interests:v1', []);
  const saved = legacy.getItem('sh:saved:trends:v1', []);
  const tags = Array.isArray(saved) ? saved.map((entry) => {
    if (!entry || typeof entry !== 'object' || !('id' in entry)) return '';
    if (typeof entry.id === 'string' && entry.id.startsWith('ct_') && 'label' in entry) {
      return entry.label;
    }
    return entry.id;
  }) : [];
  return [...(Array.isArray(interests) ? interests : []), ...tags];
}

// Read both older lists until the first edit. Even an empty new list is authoritative,
// so an unfollowed bookmark cannot reappear on reload.
export const interestsAtom = atomWithStorage<string[]>('sh:communities:v1', [], {
  ...storage,
  getItem(key, fallback) {
    const items = safeLocalStringStorage.getItem(key) === null
      ? previousCommunities() : storage.getItem(key, fallback);
    return Array.isArray(items) ? [...new Set(items.map(topicName).filter(Boolean))] : fallback;
  },
}, { getOnInit: true });
