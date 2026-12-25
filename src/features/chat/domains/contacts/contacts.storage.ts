/**
 * Contact storage — ported from
 * `superhero-app/src/features/chat/domains/contacts/contacts.storage.ts`.
 *
 * Over the session's encrypted KV store (`../../storage/chat-store`). Contact
 * records carry partner pubkeys / nicknames, so they are sealed at rest with the
 * message history rather than written to plaintext IndexedDB.
 */
import type { Contact, StoredContacts } from '../../core/types';
import { StorageKeys } from '../../core/constants';
import { getChatStore, inTurn, readRecord } from '../../storage/chat-store';

/** Persist the full contact map. */
export async function saveContacts(contacts: StoredContacts): Promise<void> {
  await getChatStore().setItem(StorageKeys.CONTACTS, JSON.stringify(contacts));
}

/** Read the contact map, dropping any malformed entries. */
async function readContacts(): Promise<StoredContacts> {
  const stored = await readRecord<Record<string, unknown>>(StorageKeys.CONTACTS, {});
  const cleaned: StoredContacts = {};
  Object.entries(stored).forEach(([key, value]) => {
    if (value != null && typeof value === 'object' && 'pubkey' in value) {
      cleaned[key] = value as Contact;
    }
  });
  return cleaned;
}

export function loadContacts(): Promise<StoredContacts> {
  return readContacts().catch(() => ({}));
}

/** Upsert one contact. */
export async function saveContact(pubkey: string, contact: Contact): Promise<void> {
  if (!contact || !contact.pubkey) return;
  await inTurn(async () => {
    const contacts = await readContacts();
    contacts[pubkey] = contact;
    await saveContacts(contacts);
  });
}

/** Read one contact, or null. Rejects when the read fails: callers replace a missing one. */
export async function getContact(pubkey: string): Promise<Contact | null> {
  const contacts = await readContacts();
  return contacts[pubkey] || null;
}

/** Remove one contact. */
export function deleteContact(pubkey: string): Promise<void> {
  return inTurn(async () => {
    const contacts = await readContacts();
    delete contacts[pubkey];
    await saveContacts(contacts);
  });
}
