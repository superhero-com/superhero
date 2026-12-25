/**
 * Direct message storage — ported from
 * `superhero-app/src/features/chat/domains/direct-messages/dm.storage.ts`.
 *
 * Persistence of DM history + read receipts + manifest, over the session's
 * ENCRYPTED KV store (`../../storage/chat-store`) instead of AsyncStorage. Key
 * names are identical to the app so the layout is 1:1; the app's `console.error`
 * diagnostics are dropped for the web build's no-console rule (reads fall back to
 * empty, writes rethrow).
 */
import type { DirectMessage, ChatManifest } from '../../core/types';
import { StorageKeys } from '../../core/constants';
import { getChatStore, inTurn, readRecord } from '../../storage/chat-store';

function getMessagesKey(pubkey: string): string {
  return `${StorageKeys.MESSAGES_PREFIX}_dm_${pubkey}`;
}

function getReadReceiptsKey(pubkey: string): string {
  return `${StorageKeys.READ_RECEIPTS_PREFIX}_dm_${pubkey}`;
}

/** Persist the full message array for a DM conversation. */
export async function saveMessages(pubkey: string, messages: DirectMessage[]): Promise<void> {
  await getChatStore().setItem(getMessagesKey(pubkey), JSON.stringify(messages));
}

const readMessages = (pubkey: string) => readRecord<DirectMessage[]>(getMessagesKey(pubkey), []);

/** Load the message array for a DM conversation, to show it (empty when it cannot be read). */
export function loadMessages(pubkey: string): Promise<DirectMessage[]> {
  return readMessages(pubkey).catch(() => []);
}

/** Update the manifest entry for a DM (best-effort — never throws). */
async function updateManifestForDM(pubkey: string, isNew: boolean): Promise<void> {
  try {
    const manifest = await readRecord<ChatManifest>(StorageKeys.CHAT_MANIFEST, {});
    const id = `dm_${pubkey}`;
    if (!isNew && manifest[id]) return;
    manifest[id] = { type: 'dm', pubkey, lastActivity: Date.now() };
    await getChatStore().setItem(StorageKeys.CHAT_MANIFEST, JSON.stringify(manifest));
  } catch {
    // manifest is a convenience index; a write failure is non-fatal
  }
}

/** Append one message and refresh the manifest. Returns false when it was already there. */
export function appendMessage(pubkey: string, message: DirectMessage): Promise<boolean> {
  return inTurn(async () => {
    const messages = await readMessages(pubkey);
    const isNew = !message.eventId || !messages.some(({ eventId }) => eventId === message.eventId);
    if (isNew) {
      messages.push(message);
      await saveMessages(pubkey, messages);
    }
    // Also for a kept message: the manifest may have been another account's, and unreadable.
    await updateManifestForDM(pubkey, isNew);
    return isNew;
  });
}

/** Patch a single message in place (by `id`). */
export function updateMessage(
  pubkey: string,
  messageId: string,
  updates: Partial<DirectMessage>,
): Promise<void> {
  return inTurn(async () => {
    const messages = await readMessages(pubkey);
    const index = messages.findIndex((m) => m.id === messageId);
    if (index !== -1) {
      messages[index] = { ...messages[index], ...updates };
      await saveMessages(pubkey, messages);
    }
  });
}

/** Remove a single message (by `id`). */
export function deleteMessage(pubkey: string, messageId: string): Promise<void> {
  return inTurn(async () => {
    const messages = await readMessages(pubkey);
    await saveMessages(pubkey, messages.filter((m) => m.id !== messageId));
  });
}

/** Clear all messages for a conversation. */
export function clearMessages(pubkey: string): Promise<void> {
  return inTurn(() => getChatStore().removeItem(getMessagesKey(pubkey)));
}

/** Record a local read receipt for a message. */
export function markAsRead(pubkey: string, messageId: string): Promise<void> {
  return inTurn(async () => {
    const key = getReadReceiptsKey(pubkey);
    const receipts = await readRecord<Record<string, number>>(key, {});
    receipts[messageId] = Date.now();
    await getChatStore().setItem(key, JSON.stringify(receipts));
  });
}

/** Read the local read receipts for a conversation. */
export function getReadReceipts(pubkey: string): Promise<Record<string, number>> {
  return readRecord<Record<string, number>>(getReadReceiptsKey(pubkey), {}).catch(() => ({}));
}
