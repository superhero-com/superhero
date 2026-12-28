/** What the account menu says about an account's chat key. Never needs the key to be unlocked. */
import type { StoredChatKey } from '@/features/chat/identity/chat-key-store';

export type ChatKeySource =
  | 'passkey' | 'phrase' | 'device'
  | 'created' | 'imported'
  /** Linked, but this device has no key for it. */
  | 'elsewhere'
  /** Linked, and a wallet on this device has not shown yet which key it derives. */
  | 'linked'
  | 'notLinked';

export type ChatIdentity =
  | { state: 'checking' | 'failed' | 'none' }
  | { state: 'known'; npub: string; source: ChatKeySource };

/** How the seed of the wallet on this device was made; `device` when that is unknown. */
export type SeedSource = 'passkey' | 'phrase' | 'device';

export function chatIdentity({
  onDevice, linked, failed, stored, derived, seed,
}: {
  onDevice: boolean;
  /** Undefined until checked, null for a wallet without a chat account. */
  linked: string | null | undefined;
  failed: boolean;
  /** Undefined until read. */
  stored: StoredChatKey | null | undefined;
  /** The key this wallet derives, once it was unlocked here. */
  derived: string | null;
  seed: SeedSource | undefined;
}): ChatIdentity {
  if (linked === undefined) {
    if (!onDevice && stored) return { state: 'known', npub: stored.npub, source: stored.origin };
    return { state: failed ? 'failed' : 'checking' };
  }
  if (linked === null) {
    return !onDevice && stored
      ? { state: 'known', npub: stored.npub, source: 'notLinked' } : { state: 'none' };
  }
  const known = (source: ChatKeySource): ChatIdentity => ({ state: 'known', npub: linked, source });
  if (!onDevice) {
    if (stored === undefined) return { state: 'checking' };
    return known(stored?.npub === linked ? stored.origin : 'elsewhere');
  }
  if (!derived) return known('linked');
  if (derived !== linked) return known('elsewhere');
  return seed ? known(seed) : { state: 'checking' };
}
