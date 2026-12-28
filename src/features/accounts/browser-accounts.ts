/** The accounts this browser can use: public data only, gathered from where each kind is kept. */
import type { WalletManifest } from '@/features/wallet/types';

export type AccountKind = 'device' | 'extension' | 'external';

export interface BrowserAccount {
  address: string;
  kind: AccountKind;
}

type OutsideAccount = { address: string; walletInfo?: { type?: string } };

export function listBrowserAccounts({
  manifest, active, used, chatKeys,
}: {
  manifest: WalletManifest | null;
  active: OutsideAccount | null;
  /** Outside accounts used here, the active one included once it was saved. */
  used: OutsideAccount[];
  /** Wallets with a chat key saved here. */
  chatKeys: string[];
}): BrowserAccount[] {
  const accounts = new Map<string, BrowserAccount>();
  const add = (address: string, kind: AccountKind) => {
    if (!accounts.has(address)) accounts.set(address, { address, kind });
  };
  manifest?.accounts.forEach(({ address }) => add(address, 'device'));
  [...used, active].forEach((account) => {
    if (account) add(account.address, account.walletInfo?.type === 'extension' ? 'extension' : 'external');
  });
  chatKeys.forEach((address) => add(address, 'external'));
  return [...accounts.values()];
}
