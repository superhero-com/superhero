/** What the account menu says about an account's chat key. Never needs the key to be unlocked. */
import type { StoredChatKey } from '@/features/chat/identity/chat-key-store';

/** Shown next to the key only when it tells the user something. */
export type ChatKeyNote =
  | 'passkey' | 'phrase' | 'imported'
  /** Linked, but its key has to be imported in this browser first. */
  | 'importNeeded'
  /** Linked to a key that this wallet does not derive. */
  | 'otherKey'
  /** The key is saved, but the wallet has not signed the link. */
  | 'unfinished';

export type ChatIdentity =
  | { state: 'checking' | 'failed' | 'none' }
  | { state: 'known'; npub: string; note?: ChatKeyNote };

/** How the seed of a wallet in this browser was made. */
export type SeedSource = 'passkey' | 'phrase' | 'unknown';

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
  const saved = stored?.origin === 'imported' ? 'imported' : undefined;
  if (linked === undefined) {
    if (!onDevice && stored) return { state: 'known', npub: stored.npub, note: saved };
    return { state: failed ? 'failed' : 'checking' };
  }
  if (linked === null) {
    return !onDevice && stored
      ? { state: 'known', npub: stored.npub, note: 'unfinished' } : { state: 'none' };
  }
  const known = (note?: ChatKeyNote): ChatIdentity => ({ state: 'known', npub: linked, note });
  if (!onDevice) {
    if (stored === undefined) return { state: 'checking' };
    return known(stored?.npub === linked ? saved : 'importNeeded');
  }
  if (!derived) return known();
  if (derived !== linked) return known('otherKey');
  if (!seed) return { state: 'checking' };
  return known(seed === 'unknown' ? undefined : seed);
}
