import { useCallback, useEffect, useRef } from 'react';
import { useAtom, useSetAtom } from 'jotai';

import { useAeSdk } from '@/hooks/useAeSdk';
import { useTransactionNotification } from '@/features/transaction-notification';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { fetchNostrLink, linkNostrIdentity } from './link-flow';
import { wasDismissedRecently, markDismissed, clearDismissal } from './storage';
import { deriveLinkIdentity, type DeriveLinkIdentity } from './identity-source';
import { nostrLinkAtom, nostrLinkAttemptAtom, nostrLinkStatusAtom } from './state';

export type NostrLinkStatus =
  | 'idle'
  | 'checking'
  | 'check-error'
  | 'linked'
  | 'prompt'
  /** Not linked, and the wallet is elsewhere: the chat screens show the setup panel. */
  | 'setup'
  | 'linking'
  | 'done'
  | 'error';

/**
 * Drives the shared `nostrLinkStatusAtom`: on the first ready account it checks
 * whether the account already has a nostr link and, if not (and not dismissed
 * in the last 24h), raises the prompt. `linkNostr` runs the claim/sign/submit
 * round-trip. A wallet without a seed here has no key to link yet, so its chat
 * screens ask instead of the prompt.
 */
export function useNostrLinkCheck(
  deriveIdentity: DeriveLinkIdentity = deriveLinkIdentity,
) {
  const [status, setStatus] = useAtom(nostrLinkStatusAtom);
  const [checkAttempt, setCheckAttempt] = useAtom(nostrLinkAttemptAtom);
  const setLink = useSetAtom(nostrLinkAtom);
  const generation = useRef(0);

  const { activeAccount, signAddressLink } = useAeSdk();
  const { notifyError } = useTransactionNotification();

  useEffect(() => {
    generation.current += 1;
    const { current } = generation;
    if (!activeAccount) {
      setStatus('idle');
      return undefined;
    }
    setStatus('checking');
    (async () => {
      try {
        const linked = await fetchNostrLink(activeAccount);
        if (generation.current !== current) return;
        setLink({ address: activeAccount, npub: linked });
        setStatus((previous) => {
          if (previous === 'linked' || previous === 'linking') return previous;
          if (linked) return 'linked';
          if (indexForAddress(activeAccount) === null) return 'setup';
          return wasDismissedRecently(activeAccount) ? 'done' : 'prompt';
        });
      } catch {
        if (generation.current === current) {
          setStatus((previous) => (previous === 'linked' || previous === 'linking' ? previous : 'check-error'));
        }
      }
    })();
    return () => { generation.current += 1; };
  }, [activeAccount, checkAttempt, setLink, setStatus]);

  const retry = useCallback(() => setCheckAttempt((attempt) => attempt + 1), [setCheckAttempt]);
  useEffect(() => {
    if (status !== 'check-error') return undefined;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [status, retry]);

  const linkNostr = useCallback(async () => {
    if (!activeAccount || status === 'linking' || status === 'linked') return;
    generation.current += 1;
    const { current } = generation;
    setStatus('linking');
    try {
      const { npub, identity } = await deriveIdentity(activeAccount);
      if (generation.current !== current) return;
      // `signAddressLink` routes through the current wallet session — inline or
      // extension / WalletConnect — so the link works for whichever the user has.
      await linkNostrIdentity({
        address: activeAccount, npub, identity, signAddressLink,
      });
      if (generation.current !== current) return;
      clearDismissal(activeAccount);
      setLink({ address: activeAccount, npub });
      // `linked`, not `done`: `done` means "unlinked, but resolved for now", and
      // every re-prompt path (`useRequestNostrLinkPrompt`, the unlock check in
      // `useRoomSession`) reopens the dialog on it — so a just-linked account
      // would be asked to enable chat again while the link tx is still settling.
      setStatus('linked');
    } catch (err) {
      if (generation.current !== current) return;
      notifyError(err instanceof Error ? err.message : 'Failed to link Nostr identity.');
      setStatus('error');
    }
  }, [activeAccount, status, signAddressLink, deriveIdentity, notifyError, setLink, setStatus]);

  const dismiss = useCallback(() => {
    if (activeAccount) markDismissed(activeAccount);
    setStatus('done');
  }, [activeAccount, setStatus]);

  return {
    status, linkNostr, dismiss, retry,
  };
}
