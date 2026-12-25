/**
 * chat-store.ts — the session-scoped KV binding the ported DM `*.storage.ts`
 * services read and write through.
 *
 * The mobile services talk to a module-level `AsyncStorage` singleton. The web
 * build binds an equivalent singleton here, but points it at the
 * ENCRYPTED-at-rest store (`createEncryptedKeyValueStore`) whose AES key is the
 * non-extractable, session-scoped key derived from the nostr secret
 * (`deriveMessageStorageKey`). The `ChatProvider` sets the binding at startup
 * (after unlock) and clears it on stop/lock, so with the session locked there is
 * no key in memory and IndexedDB holds ciphertext only.
 *
 * All chat domain data (messages, contacts, profiles, manifest, unread counts,
 * recents) goes through this one sealed store — a passive IndexedDB read yields
 * ciphertext, never partner names / profile fields in the clear. Only the KEY
 * NAMES leak (the accepted R-09 residual).
 */
import { UnreadableRecordError, type KeyValueStore } from './kv-store';

let store: KeyValueStore | null = null;

/** Bind the session's encrypted KV store. Called by `ChatProvider` on startup. */
export function setChatStore(next: KeyValueStore): void {
  store = next;
}

/** Drop the store binding (on stop / lock / teardown). */
export function clearChatStore(): void {
  store = null;
}

/** The current session store, or throw when chat is locked / uninitialised. */
export function getChatStore(): KeyValueStore {
  if (!store) {
    throw new Error('Chat storage is not initialised — unlock chat first.');
  }
  return store;
}

/**
 * Tells later whether the store open now still is. Work that outlasts a lock must not put messages
 * back on screen, nor store them for whoever has unlocked chat since.
 */
export function watchChatStore(): () => boolean {
  const opened = store;
  return () => opened !== null && opened === store;
}

let lastChange: Promise<unknown> = Promise.resolve();

/**
 * Runs a change of a stored record after the ones asked for before it. Each change reads a whole
 * record and writes it back, so two at once would drop one of them. Do not nest: the inner change
 * would wait for the outer one forever.
 */
export function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const result = lastChange.then(change);
  lastChange = result.catch(() => {});
  return result;
}

/**
 * Reads the record a change starts from. Rejects when the read fails: taken as empty, the record
 * would be written back with nothing but the change in it. One whose content cannot be read is
 * lost already, so that does count as empty.
 */
export async function readRecord<T>(key: string, empty: T): Promise<T> {
  try {
    const data = await getChatStore().getItem(key);
    return data ? JSON.parse(data) : empty;
  } catch (error) {
    if (error instanceof UnreadableRecordError || error instanceof SyntaxError) return empty;
    throw error;
  }
}
