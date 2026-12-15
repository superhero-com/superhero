import type { KeyValueStore } from './service';

/** The store keys of every account's state start with this. */
export const NEARBY_STORE_PREFIX = 'nearby:v1:';

/**
 * Where friends nearby keeps what must work while chat is locked: unfollows
 * and blocks, which withdraw our area at once. They are on-chain facts; the
 * service keeps everything else in the chat session's encrypted store.
 */
export const nearbyStore: KeyValueStore = {
  getItem: async (key) => localStorage.getItem(key),
  setItem: async (key, value) => localStorage.setItem(key, value),
  removeItem: async (key) => localStorage.removeItem(key),
};
