/**
 * Several accounts on this device's wallet.
 *
 * Every account is derived from the one recovery phrase in the vault, at its
 * own index (`m/44'/457'/{index}'/0'/0'`, see `derivation.ts`). The cleartext
 * manifest lists the indices in use, their labels and which one is active; the
 * signer, chat and the passkey connect all read it already, so an account added
 * here signs and chats like the first one.
 *
 * Two operations need the phrase, and both go through the same in-page unlock
 * as a signature (`requestUnlock`), with their own prompt wording:
 *  - adding an account derives the next address, then drops the phrase;
 *  - showing the phrase returns it to the caller, who must hold it only while
 *    it is on screen.
 *
 * Nothing here writes secret material anywhere. The manifest stays public data.
 */
import { deriveAccount } from './derivation';
import { loadManifest, saveManifest } from './manifest-store';
import { unlockVault, type VaultRecord } from './vault-record';
import type { UnlockProvider } from './inline-signer';
import type { WalletAccount, WalletManifest } from './types';

/** Fired on `window` whenever this module changes the manifest. */
export const DEVICE_ACCOUNTS_EVENT = 'wallet:accounts-changed';

const notify = () => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(DEVICE_ACCOUNTS_EVENT));
};

/**
 * The lowest index not in use. A removed account comes back at its old index,
 * so removing one is never a loss: adding an account restores it.
 */
export function nextAccountIndex(manifest: WalletManifest | null): number {
  const used = new Set((manifest?.accounts ?? []).map((a) => a.index));
  let index = 0;
  while (used.has(index)) index += 1;
  return index;
}

/** Default label for a new account: the first free "Account N". */
export function defaultAccountLabel(manifest: WalletManifest | null): string {
  const labels = new Set((manifest?.accounts ?? []).map((a) => a.label));
  let n = (manifest?.accounts.length ?? 0) + 1;
  while (labels.has(`Account ${n}`)) n += 1;
  return `Account ${n}`;
}

/** Add an account and make it the active one. Pure. */
export function withAccount(
  manifest: WalletManifest | null,
  account: WalletAccount,
): WalletManifest {
  const accounts = (manifest?.accounts ?? []).filter((a) => a.address !== account.address);
  return {
    accounts: [...accounts, account].sort((a, b) => a.index - b.index),
    activeAddress: account.address,
  };
}

/** Point the manifest at `address`. Pure; unknown addresses leave it unchanged. */
export function withActive(manifest: WalletManifest, address: string): WalletManifest {
  if (!manifest.accounts.some((a) => a.address === address)) return manifest;
  return { ...manifest, activeAddress: address };
}

/**
 * Remove an account from this device's list. Pure. Never removes the last one:
 * logging out of the whole wallet is the normal disconnect, which keeps the
 * vault. When the active account goes, the lowest remaining index takes over.
 */
export function withoutAccount(manifest: WalletManifest, address: string): WalletManifest {
  const accounts = manifest.accounts.filter((a) => a.address !== address);
  if (accounts.length === manifest.accounts.length) return manifest;
  if (accounts.length === 0) {
    throw new Error('wallet: cannot remove the only account on this device');
  }
  const activeAddress = manifest.activeAddress === address || !manifest.activeAddress
    ? accounts[0].address
    : manifest.activeAddress;
  return { accounts, activeAddress };
}

/** Persist a manifest change and tell the UI. */
export function commitManifest(manifest: WalletManifest): void {
  saveManifest(manifest);
  notify();
}

/** The account list for `address`'s wallet, or `null` when it is not a device wallet account. */
export function deviceAccountsFor(address?: string | null): WalletManifest | null {
  if (!address) return null;
  const manifest = loadManifest();
  if (!manifest?.accounts.some((a) => a.address === address)) return null;
  return manifest;
}

/**
 * Unlock once and derive the address at `index`. Returns the public address
 * only; the phrase is dropped before this returns.
 */
export async function deriveAccountAddress(
  record: VaultRecord,
  unlock: UnlockProvider,
  index: number,
): Promise<string> {
  const { factorId, kek } = await unlock(record, { kind: 'add-account' });
  let mnemonic: string | undefined;
  try {
    ({ mnemonic } = await unlockVault(record, factorId, kek));
    return deriveAccount(mnemonic, index).address;
  } finally {
    mnemonic = undefined;
  }
}

/**
 * Unlock and return the recovery phrase so the user can write it down. The
 * caller shows it, then drops it: never store it, log it or send it anywhere.
 */
export async function revealRecoveryPhrase(
  record: VaultRecord,
  unlock: UnlockProvider,
): Promise<string> {
  const { factorId, kek } = await unlock(record, { kind: 'export-phrase' });
  const { mnemonic } = await unlockVault(record, factorId, kek);
  return mnemonic;
}
