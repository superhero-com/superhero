/**
 * Conversation storage — ported from
 * `superhero-app/src/features/chat/domains/conversations/conversations.storage.ts`.
 *
 * Unread counts + chat manifest over the session's encrypted KV store, plus the
 * account-switch data wipe. `claimStoredChats` is the security-critical one: it
 * removes every `CHAT_`/`NOSTR_` record of another account, so one account's DMs
 * never leak into another's inbox after a wallet switch.
 */
import type { StoredUnreadCounts, ChatManifest } from '../../core/types';
import { StorageKeys } from '../../core/constants';
import { getChatStore, inTurn, readRecord } from '../../storage/chat-store';
import type { KeyValueStore } from '../../storage/kv-store';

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

// ---- Owner ------------------------------------------------------------------

/**
 * Makes `pubkey` the owner of the chats on this device, removing those of another account. For
 * when chat opens, not when the account changes: the same account often comes back, and logging
 * out reloads the page, which can cut a wipe short. Chats with no recorded owner are older than
 * this record, and stay.
 */
export function claimStoredChats(device: KeyValueStore, pubkey: string): Promise<void> {
  return inTurn(async () => {
    const owner = await device.getItem(StorageKeys.OWNER);
    if (owner === pubkey) return;
    if (owner) {
      const keys = await device.getAllKeys();
      await device.multiRemove(
        keys.filter((key) => key.startsWith('CHAT_') || key.startsWith('NOSTR_')),
      );
    }
    await device.setItem(StorageKeys.OWNER, pubkey);
  });
}
