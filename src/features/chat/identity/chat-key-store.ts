/**
 * Chat keys of wallets whose seed is not on this device (extension, WalletConnect).
 *
 * Only the password-encrypted NIP-49 form is written, next to public data. The raw key, its
 * nsec and the password must never reach this module, so every record is rebuilt field by field.
 */
import { createIndexedDbKeyValueStore } from '../storage/kv-store';

export type ChatKeyOrigin = 'created' | 'imported';

export interface StoredChatKey {
  /** The wallet (`ak_…`) this chat key belongs to. */
  address: string;
  ncryptsec: string;
  npub: string;
  origin: ChatKeyOrigin;
  createdAt: number;
}

const ENCRYPTED_KEY = /^ncryptsec1[02-9ac-hj-np-z]+$/;
const PUBLIC_KEY = /^npub1[02-9ac-hj-np-z]+$/;

const store = createIndexedDbKeyValueStore({ dbName: 'superhero-chat-keys', storeName: 'keys' });
const listeners = new Set<() => void>();

/** Called after a key was saved in this tab. */
export function subscribeChatKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function parse(address: string, raw: string | null): StoredChatKey | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredChatKey>;
    if (!ENCRYPTED_KEY.test(value.ncryptsec ?? '') || !PUBLIC_KEY.test(value.npub ?? '')) return null;
    return {
      address,
      ncryptsec: value.ncryptsec!,
      npub: value.npub!,
      origin: value.origin === 'created' ? 'created' : 'imported',
      createdAt: Number(value.createdAt) || 0,
    };
  } catch {
    return null;
  }
}

/** The key saved for this wallet, or null. Rejects when the browser cannot read its storage. */
export async function loadChatKey(address: string): Promise<StoredChatKey | null> {
  return parse(address, await store.getItem(address));
}

export async function listChatKeys(): Promise<StoredChatKey[]> {
  const entries = await store.multiGet(await store.getAllKeys());
  return entries.flatMap(([address, raw]) => parse(address, raw) ?? []);
}

export async function saveChatKey(key: StoredChatKey): Promise<void> {
  if (!ENCRYPTED_KEY.test(key.ncryptsec) || !PUBLIC_KEY.test(key.npub)) {
    throw new Error('Only an encrypted chat key can be saved.');
  }
  await store.setItem(key.address, JSON.stringify({
    ncryptsec: key.ncryptsec,
    npub: key.npub,
    origin: key.origin,
    createdAt: key.createdAt,
  }));
  listeners.forEach((listener) => listener());
}
