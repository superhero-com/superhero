import { useCallback } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAccount } from '@/hooks';
import { indexForAddress } from '@/features/wallet/manifest-store';
import {
  nostrLinkAtom, nostrLinkAttemptAtom, nostrLinkStatusAtom,
} from '@/features/nostr-link/state';
import { toNpub } from '@/features/nostr-link/chat-setup';
import { useStoredChatKey } from './useStoredChatKey';

export type ChatSetupState =
  /** The key is here or derived here: chat only needs unlocking. */
  | { state: 'ready' }
  | { state: 'checking' }
  | { state: 'failed' }
  /** No chat account yet. */
  | { state: 'new' }
  /** Linked to a key that is not on this device. */
  | { state: 'import'; npub: string }
  /** The key is here, but the wallet has not signed the link. */
  | { state: 'link'; npub: string };

/** What the active wallet still needs before chat can be unlocked. */
export function useChatSetup(): ChatSetupState & { external: boolean; retry: () => void } {
  const { activeAccount } = useAccount();
  const external = !!activeAccount && indexForAddress(activeAccount) === null;
  const { key, failed, reload } = useStoredChatKey(external ? activeAccount : undefined);
  const status = useAtomValue(nostrLinkStatusAtom);
  const link = useAtomValue(nostrLinkAtom);
  const setAttempt = useSetAtom(nostrLinkAttemptAtom);

  const retry = useCallback(() => {
    reload();
    setAttempt((attempt) => attempt + 1);
  }, [reload, setAttempt]);

  const resolve = (): ChatSetupState => {
    if (!external) return { state: 'ready' };
    if (failed) return { state: 'failed' };
    if (key === undefined) return { state: 'checking' };
    if (link?.address !== activeAccount) {
      // A saved key opens chat even while its link cannot be checked.
      if (key) return { state: 'ready' };
      return { state: status === 'check-error' ? 'failed' : 'checking' };
    }
    if (link.npub) {
      const npub = toNpub(link.npub);
      return key?.npub === npub ? { state: 'ready' } : { state: 'import', npub };
    }
    return key ? { state: 'link', npub: key.npub } : { state: 'new' };
  };

  return { ...resolve(), external, retry };
}
