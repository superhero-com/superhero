import { NostrIdentityLockedError } from '@/features/chat/identity/revocable-identity';
import { roomKeySession } from '@/features/chat/session/room-session';
import { chatStoreOwner, getChatStore } from '@/features/chat/storage/chat-store';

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

/** Whether the chat session holds `pubkey`'s key: after an account switch it holds another. */
export const holdsKey = (pubkey: string) => roomKeySession.keys?.publicKey === pubkey;

const chatStores = new Map<string, KeyValueStore>();

/**
 * The chat session's encrypted store, for `pubkey` only, looked up on every
 * call: once chat locks, or holds another account's key, friends nearby can
 * neither read nor write what it keeps there. One per key, as the service
 * queues calls by store.
 */
export function nearbyChatStore(pubkey: string): KeyValueStore {
  let store = chatStores.get(pubkey);
  if (!store) {
    const chatStore = () => {
      if (!holdsKey(pubkey) || chatStoreOwner() !== pubkey) throw new NostrIdentityLockedError();
      return getChatStore();
    };
    store = {
      getItem: async (key) => chatStore().getItem(key),
      setItem: async (key, value) => chatStore().setItem(key, value),
      removeItem: async (key) => chatStore().removeItem(key),
    };
    chatStores.set(pubkey, store);
  }
  return store;
}
