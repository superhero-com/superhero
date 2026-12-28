/** What the account menu says about an account's chat key. Never needs the key to be unlocked. */
import type { StoredChatKey } from '@/features/chat/identity/chat-key-store';

/** What the key is made from: the wallet's seed, or a key of its own, created or imported. */
export type ChatKeySource = 'passkey' | 'phrase' | 'privateKey';
export type ChatKeyNote =
  /** Linked, but its key has to be imported in this browser first. */
  | 'importNeeded'
  /** Linked to a key that this wallet does not derive. */
  | 'otherKey'
  /** The key is saved, but the wallet has not signed the link. */
  | 'unfinished';

export type ChatIdentity =
  | { state: 'checking' | 'failed' | 'none' }
  | { state: 'known'; npub: string; source?: ChatKeySource; note?: ChatKeyNote };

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
  const saved: ChatIdentity | null = !onDevice && stored
    ? { state: 'known', npub: stored.npub, source: 'privateKey' } : null;
  if (linked === undefined) return saved ?? { state: failed ? 'failed' : 'checking' };
  if (linked === null) return saved ? { ...saved, note: 'unfinished' } : { state: 'none' };
  const known = { state: 'known' as const, npub: linked };
  if (!onDevice) {
    if (stored === undefined) return { state: 'checking' };
    return saved && stored?.npub === linked ? saved : { ...known, note: 'importNeeded' };
  }
  if (!derived) return known;
  if (derived !== linked) return { ...known, note: 'otherKey' };
  if (!seed) return { state: 'checking' };
  return seed === 'unknown' ? known : { ...known, source: seed };
}
