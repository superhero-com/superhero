/**
 * React binding for the token-gated room signing session. Exposes the revocable
 * identity to hand to a {@link GatedRoomClient}, the current nostr pubkey, and an
 * `unlock` action, and re-renders on lock/unlock (including the 30-min idle lock)
 * via `useSyncExternalStore`.
 */
import {
  useCallback, useEffect, useRef, useState, useSyncExternalStore,
} from 'react';
import { useAtomCallback } from 'jotai/utils';

import { useAccount } from '@/hooks';
import { fetchNostrLink } from '@/features/nostr-link/link-flow';
import { nostrLinkAtom, nostrLinkStatusAtom } from '@/features/nostr-link/state';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { isUnlockPromptMounted, subscribeUnlockPrompt } from '@/features/wallet/unlock-broker';
import {
  ChatUnlockCancelled, isChatPasswordPromptMounted, subscribeChatPasswordPrompt,
} from '../identity/chat-key-prompt';
import type { NostrIdentityProvider } from '../identity/nostr-identity';
import {
  lockRoomSession,
  isRoomSessionUnlocked,
  retainRoomSessionForAccount,
  roomKeySession,
  roomRevocableIdentity,
  subscribeRoomSession,
  unlockRoomSession,
} from '../session/room-session';

export interface UseRoomSessionResult {
  /** Revocable provider to sign room posts / NIP-42 AUTH, or `null` when locked. */
  identity: NostrIdentityProvider | null;
  /** The unlocked nostr hex pubkey, or `null` when locked. */
  pubkey: string | null;
  /** Whether the session currently holds a key. */
  isUnlocked: boolean;
  /** True while an unlock is mid-flight (user verification / derivation). */
  isUnlocking: boolean;
  /** The dialog that asks this account to unlock has finished mounting. */
  canUnlock: boolean;
  /** Last unlock error, or `null`. */
  error: Error | null;
  /** Unlock the session for the active account. */
  unlock: () => Promise<void>;
  /** Explicitly lock the session. */
  lock: () => void;
}

export function useRoomSession(): UseRoomSessionResult {
  const { activeAccount } = useAccount();
  const accountRef = useRef(activeAccount);
  accountRef.current = activeAccount;
  const external = !!activeAccount && indexForAddress(activeAccount) === null;
  const canUnlock = useSyncExternalStore(
    external ? subscribeChatPasswordPrompt : subscribeUnlockPrompt,
    external ? isChatPasswordPromptMounted : isUnlockPromptMounted,
    () => false,
  );
  const isUnlocked = useSyncExternalStore(
    subscribeRoomSession,
    () => isRoomSessionUnlocked(activeAccount),
    () => false,
  );
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => { retainRoomSessionForAccount(activeAccount); }, [activeAccount]);

  // Unlocking caches the key locally but does NOT register the account's npub,
  // leaving a session peers cannot reach — they resolve `ak_…` → npub through the
  // link. An unlock click is an explicit "I want to use chat", so re-raise the
  // prompt even for an account that dismissed it earlier (`done`).
  const promptLinkIfUnlinked = useAtomCallback(
    useCallback(async (get, set, address: string) => {
      const status = get(nostrLinkStatusAtom);
      if (accountRef.current !== address || status === 'checking'
        || status === 'linked' || status === 'linking' || status === 'prompt') return;
      const linked = await fetchNostrLink(address);
      if (accountRef.current !== address) return;
      set(nostrLinkAtom, { address, npub: linked });
      set(nostrLinkStatusAtom, (previous) => {
        if (previous === 'linked' || previous === 'linking') return previous;
        if (linked) return 'linked';
        return indexForAddress(address) === null ? 'setup' : 'prompt';
      });
    }, []),
  );

  const unlock = useCallback(async () => {
    if (!activeAccount) {
      setError(new Error('Connect an account to unlock chat.'));
      return;
    }
    setIsUnlocking(true);
    setError(null);
    try {
      await unlockRoomSession(activeAccount);
    } catch (e) {
      if (e instanceof ChatUnlockCancelled) return;
      setError(e instanceof Error ? e : new Error('Failed to unlock chat.'));
      return;
    } finally {
      setIsUnlocking(false);
    }
    // Outside the unlock's own try: a failed link lookup must not report the
    // session — which is unlocked — as having failed to unlock.
    await promptLinkIfUnlinked(activeAccount).catch(() => {});
  }, [activeAccount, promptLinkIfUnlinked]);

  const lock = useCallback(() => lockRoomSession(), []);

  return {
    identity: isUnlocked ? roomRevocableIdentity : null,
    pubkey: isUnlocked ? roomKeySession.keys?.publicKey ?? null : null,
    isUnlocked,
    isUnlocking,
    canUnlock,
    error,
    unlock,
    lock,
  };
}
