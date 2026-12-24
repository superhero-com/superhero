/**
 * The one v1 `NostrIdentityProvider` implementation: a provider
 * backed by the seed-derived nostr key.
 *
 * Custody property: the secret key bytes are captured in this closure and NEVER
 * returned. Callers get sign / encrypt / decrypt, not the key — so a raw nostr
 * secret cannot leak out through this seam by construction. The `UserKeys` it is
 * built from is the session-cached, memory-only nostr handle
 * (`../identity/nostr-session`); this factory persists nothing, and keeps NIP-44
 * conversation keys in memory only while the session holds that handle.
 */
import { finalizeEvent, type EventTemplate } from 'nostr-tools/pure';
import * as nip04 from 'nostr-tools/nip04';
import { hexToBytes } from '@noble/hashes/utils.js';
import type { UserKeys, NostrEvent } from '../core/types';
import type { NostrIdentityProvider } from './nostr-identity';

type Nip44 = typeof import('nostr-tools/nip44');

let nip44: Promise<Nip44> | undefined;

/** Only friends nearby uses NIP-44, and chat is in the first bundle the app loads. */
function loadNip44(): Promise<Nip44> {
  nip44 ??= import('nostr-tools/nip44').catch((error: unknown) => {
    nip44 = undefined;
    throw error;
  });
  return nip44;
}

/**
 * NIP-44 conversation keys by session key, then by peer. The session hands out
 * a new provider on every call, so the cache can't live in one. The outer layer
 * of every gift wrap opened comes from a one-time key, so the oldest entry goes
 * first and a friend's key stays.
 */
const conversations = new WeakMap<UserKeys, Map<string, Uint8Array>>();
const MAX_CONVERSATIONS = 1024;

function conversationKey(
  { getConversationKey }: Nip44,
  keys: UserKeys,
  secretKey: Uint8Array,
  peer: string,
): Uint8Array {
  let byPeer = conversations.get(keys);
  if (!byPeer) {
    byPeer = new Map();
    conversations.set(keys, byPeer);
  }
  let key = byPeer.get(peer);
  if (key) {
    byPeer.delete(peer);
  } else {
    key = getConversationKey(secretKey, peer);
    if (byPeer.size >= MAX_CONVERSATIONS) byPeer.delete(byPeer.keys().next().value as string);
  }
  byPeer.set(peer, key);
  return key;
}

export function createDerivedNostrIdentity(keys: UserKeys): NostrIdentityProvider {
  // Bytes live only in this closure; `keys.privateKey` (hex) is never re-exposed.
  const secretKey = hexToBytes(keys.privateKey);
  const { publicKey } = keys;

  return {
    async getPublicKey() {
      return publicKey;
    },
    async signEvent(template: EventTemplate) {
      return finalizeEvent(template, secretKey) as unknown as NostrEvent;
    },
    async nip04Encrypt(recipientPubkey: string, plaintext: string) {
      return nip04.encrypt(secretKey, recipientPubkey, plaintext);
    },
    async nip04Decrypt(senderPubkey: string, ciphertext: string) {
      return nip04.decrypt(secretKey, senderPubkey, ciphertext);
    },
    async nip44Encrypt(recipientPubkey: string, plaintext: string) {
      const lib = await loadNip44();
      return lib.encrypt(plaintext, conversationKey(lib, keys, secretKey, recipientPubkey));
    },
    async nip44Decrypt(senderPubkey: string, ciphertext: string) {
      const lib = await loadNip44();
      return lib.decrypt(ciphertext, conversationKey(lib, keys, secretKey, senderPubkey));
    },
  };
}
