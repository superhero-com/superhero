import { useCallback, useMemo, useState } from 'react';
import { useAtom, useSetAtom, useStore } from 'jotai';
import {
  leftExternalAccountAtom, reconnectWalletAtom, walletConnectedAtom, walletInfoAtom,
  type ExternalSwitch,
} from '@/atoms/walletAtoms';
import { useChatKeyAddresses } from '@/features/chat/hooks/useChatKeyAddresses';
import { indexForAddress, loadManifest, saveManifest } from '@/features/wallet/manifest-store';
import { useAeSdk } from '@/hooks/useAeSdk';
import { listBrowserAccounts, type BrowserAccount } from './browser-accounts';

export type SwitchProblem = Exclude<ExternalSwitch, 'switched'>;

/** The accounts of this browser, and moving between them. A failed switch changes nothing. */
export function useAccountSwitch() {
  const store = useStore();
  const { activeAccount, addStaticAccount, setAccounts } = useAeSdk();
  const [walletInfo, setWalletInfo] = useAtom(walletInfoAtom);
  const setWalletConnected = useSetAtom(walletConnectedAtom);
  const [left, setLeft] = useAtom(leftExternalAccountAtom);
  const chatKeys = useChatKeyAddresses();
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ address: string; reason: SwitchProblem } | null>(null);

  const accounts = useMemo(() => listBrowserAccounts({
    manifest: loadManifest(),
    active: activeAccount ? { address: activeAccount, walletInfo } : null,
    left,
    chatKeys,
  }), [activeAccount, walletInfo, left, chatKeys]);

  const switchTo = useCallback(async ({ address, kind }: BrowserAccount): Promise<boolean> => {
    if (address === activeAccount) return true;
    setProblem(null);
    setPending(address);
    const goTo = async () => {
      if (activeAccount && indexForAddress(activeAccount) === null) {
        setLeft({ address: activeAccount, walletInfo });
      }
      setWalletConnected(false);
      setWalletInfo(undefined);
      setAccounts([]);
      await addStaticAccount(address);
    };
    try {
      if (kind === 'device') {
        const manifest = loadManifest();
        if (manifest) saveManifest({ ...manifest, activeAddress: address });
        await goTo();
        return true;
      }
      const result = await store.get(reconnectWalletAtom).switchTo(address);
      if (result === 'switched') return true;
      // No extension here, and none was used with this account: its wallet signs through a link.
      if (result === 'not-found' && kind === 'external') {
        await goTo();
        return true;
      }
      setProblem({ address, reason: result });
      return false;
    } finally {
      setPending(null);
    }
  }, [
    activeAccount, addStaticAccount, setAccounts, setLeft, setWalletConnected, setWalletInfo, store,
    walletInfo,
  ]);

  return {
    accounts, activeAccount, pending, problem, switchTo,
  };
}
