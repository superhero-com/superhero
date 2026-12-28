import { useEffect, useRef } from 'react';
import { useAtom, useStore } from 'jotai';
import { knownChainName } from '@/utils/chainNames';
import { chainNamesAtom, nameSetupAtom, preferredChainNamesAtom } from '@/atoms/walletAtoms';
import { useModal } from '@/hooks/useModal';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';

/** Normal logins stay in their original dialog. A deep link, extension switch or reload
 * can restore an account without that dialog. Resume the same required step there. */
export function useResumeNameSetup(account: string | undefined, connected: boolean) {
  const { openedModals, openModal } = useModal();
  const [pending, setPending] = useAtom(nameSetupAtom);
  const store = useStore();
  const last = useRef({ account, connected: false });
  const showing = openedModals.some(({ name }) => name === 'connect-wallet' || name === 'onboarding');
  const opening = useRef(false);

  useEffect(() => {
    const login = last.current.account !== account || (connected && !last.current.connected);
    last.current = { account, connected };
    if (!account) {
      if (pending) setPending(null);
      opening.current = false;
      return;
    }
    if (showing) {
      opening.current = false;
      return;
    }
    if (opening.current) return;
    const skipped = safeLocalStringStorage.getItem(`sh:chain-name-step-dismissed:${account}`);
    if (!login && pending !== account && skipped !== '1') return;
    if (knownChainName(
      store.get(chainNamesAtom)[account],
      store.get(preferredChainNamesAtom)[account]?.name,
    )) {
      if (pending) setPending(null);
      if (skipped) safeLocalStringStorage.removeItem(`sh:chain-name-step-dismissed:${account}`);
      return;
    }
    opening.current = true;
    setPending(account);
    openModal({ name: 'connect-wallet', props: { resumeAddress: account } });
  }, [account, connected, pending, showing, setPending, openModal, store]);
}
