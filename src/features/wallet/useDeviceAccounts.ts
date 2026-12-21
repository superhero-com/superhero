import {
  useCallback, useEffect, useState,
} from 'react';
import { useAeSdk } from '@/hooks/useAeSdk';
import { loadManifest } from './manifest-store';
import { createIndexedDbVaultStore } from './vault-store';
import { requestUnlock } from './unlock-broker';
import {
  DEVICE_ACCOUNTS_EVENT,
  commitManifest,
  defaultAccountLabel,
  deriveAccountAddress,
  deviceAccountsFor,
  nextAccountIndex,
  revealRecoveryPhrase,
  withAccount,
  withActive,
  withoutAccount,
} from './device-accounts';
import type { WalletManifest } from './types';

/**
 * The accounts of this device's wallet, for the account menu and the Accounts
 * screen. `manifest` is null when the signed-in account is not one of them
 * (an extension or wallet app connection): then there is one account and
 * nothing to switch to.
 */
export function useDeviceAccounts() {
  const { activeAccount, addStaticAccount } = useAeSdk();
  const [manifest, setManifest] = useState<WalletManifest | null>(
    () => deviceAccountsFor(activeAccount),
  );

  useEffect(() => {
    const sync = () => setManifest(deviceAccountsFor(activeAccount));
    sync();
    window.addEventListener(DEVICE_ACCOUNTS_EVENT, sync);
    // Another tab of the app changed the list.
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(DEVICE_ACCOUNTS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [activeAccount]);

  const switchTo = useCallback(async (address: string) => {
    const current = loadManifest();
    if (!current || address === activeAccount) return;
    commitManifest(withActive(current, address));
    await addStaticAccount(address);
  }, [activeAccount, addStaticAccount]);

  /** Unlocks once, adds the next account and switches to it. Returns its address. */
  const addAccount = useCallback(async () => {
    const record = await createIndexedDbVaultStore().load();
    if (!record) throw new Error('There is no wallet on this device.');
    const before = loadManifest();
    const index = nextAccountIndex(before);
    const address = await deriveAccountAddress(record, requestUnlock, index);
    commitManifest(withAccount(loadManifest(), {
      index, address, label: defaultAccountLabel(before),
    }));
    await addStaticAccount(address);
    return address;
  }, [addStaticAccount]);

  /** Unlocks and returns the phrase. Hold it only while it is on screen. */
  const revealPhrase = useCallback(async () => {
    const record = await createIndexedDbVaultStore().load();
    if (!record) throw new Error('There is no wallet on this device.');
    return revealRecoveryPhrase(record, requestUnlock);
  }, []);

  /**
   * Take `address` off this device's list. Returns false when it is the only
   * account, so the caller logs out of the wallet instead.
   */
  const removeAccount = useCallback(async (address: string) => {
    const current = loadManifest();
    if (!current || current.accounts.length <= 1) return false;
    const next = withoutAccount(current, address);
    commitManifest(next);
    if (address === activeAccount && next.activeAddress) {
      await addStaticAccount(next.activeAddress);
    }
    return true;
  }, [activeAccount, addStaticAccount]);

  return {
    manifest,
    accounts: manifest?.accounts ?? [],
    isDeviceWallet: !!manifest,
    switchTo,
    addAccount,
    revealPhrase,
    removeAccount,
  };
}
