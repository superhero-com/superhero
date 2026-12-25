/**
 * Conversation storage — ported from
 * `superhero-app/src/features/chat/domains/conversations/conversations.storage.ts`.
 *
 * Unread counts + chat manifest over the session's encrypted KV store, plus the
 * account-switch data wipe. `clearAllConversationData` is the security-critical
 * one: it removes every `CHAT_`/`NOSTR_` record so one account's DMs never leak
 * into another's inbox after a wallet switch.
 */
import type { StoredUnreadCounts, ChatManifest } from '../../core/types';
import { StorageKeys } from '../../core/constants';
import {
  getChatStore, hasChatStore, inTurn, readRecord,
} from '../../storage/chat-store';

// ---- Unread counts ----------------------------------------------------------

export async function saveUnreadCounts(counts: StoredUnreadCounts): Promise<void> {
  await getChatStore().setItem(StorageKeys.UNREAD_COUNTS, JSON.stringify(counts));
}

const readUnreadCounts = () => readRecord<StoredUnreadCounts>(StorageKeys.UNREAD_COUNTS, {});

export function loadUnreadCounts(): Promise<StoredUnreadCounts> {
  return readUnreadCounts().catch(() => ({}));
}

export function incrementUnreadCount(conversationId: string): Promise<void> {
  return inTurn(async () => {
    const counts = await readUnreadCounts();
    counts[conversationId] = (counts[conversationId] || 0) + 1;
    await saveUnreadCounts(counts);
  });
}

export function clearUnreadCount(conversationId: string): Promise<void> {
  return inTurn(async () => {
    const counts = await readUnreadCounts();
    counts[conversationId] = 0;
    await saveUnreadCounts(counts);
  });
}

// ---- Chat manifest ----------------------------------------------------------

/** Read the chat manifest (which conversations exist). */
export function getChatManifest(): Promise<ChatManifest> {
  return readRecord<ChatManifest>(StorageKeys.CHAT_MANIFEST, {}).catch(() => ({}));
}

export async function saveChatManifest(manifest: ChatManifest): Promise<void> {
  await getChatStore().setItem(StorageKeys.CHAT_MANIFEST, JSON.stringify(manifest));
}

// ---- Cleanup ----------------------------------------------------------------

/**
 * Remove every chat record from the store (the account-switch wipe). No-op when
 * no session store is bound (already locked).
 */
export async function clearAllConversationData(): Promise<void> {
  if (!hasChatStore()) return;
  const store = getChatStore();
  const keys = await store.getAllKeys();
  const chatKeys = keys.filter((key) => key.startsWith('CHAT_') || key.startsWith('NOSTR_'));
  if (chatKeys.length > 0) {
    await store.multiRemove(chatKeys);
  }
}
