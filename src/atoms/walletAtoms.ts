import { CurrencyCode } from '@/utils/types';
import type { PreferredChainNames } from '@/utils/preferredChainName';
import { getSafeLocalStringStorage, safeLocalJSONStorage } from '@/utils/jotaiSafeLocalStorage';
import { atom } from 'jotai';
import { atomWithStorage, createJSONStorage } from 'jotai/utils';
import { WalletInfo } from 'node_modules/@aeternity/aepp-sdk/es/aepp-wallet-communication/rpc/types';

// Types from rootSlice
export interface TokenBalance {
  token: string;
  balance: string;
}

// Core wallet state atoms with persistence (quota-safe; see jotaiSafeLocalStorage)
export const addressAtom = atomWithStorage<string | null>('wallet:address', null, safeLocalJSONStorage);
// Preserve aettos exactly. Older persisted sessions stored rounded numbers.
export const balanceAtom = atomWithStorage<Record<string, string | number>>('wallet:balance', {}, safeLocalJSONStorage);
export const selectedCurrencyAtom = atomWithStorage<CurrencyCode>('wallet:currency', 'usd', safeLocalJSONStorage);
export const tokenBalancesAtom = atomWithStorage<TokenBalance[]>(
  'wallet:tokenBalances',
  [],
  createJSONStorage<TokenBalance[]>(getSafeLocalStringStorage),
);
export const tokenPricesAtom = atomWithStorage<Record<string, string>>('wallet:tokenPrices', {}, safeLocalJSONStorage);
export const cookiesConsentAtom = atomWithStorage<Record<string, boolean>>('wallet:cookiesConsent', {}, safeLocalJSONStorage);
/** An account's balance of one AEX-9 token. */
export interface Aex9Balance {
  contract_id: string;
  /** In the token's smallest unit, every digit kept. */
  amount: string;
  decimals: number;
  token_name?: string;
  token_symbol?: string;
}

/** In-memory only — full AEX-9 lists can exceed localStorage quota when paginated from MDW. */
export const aex9BalancesAtom = atom<Record<string, Aex9Balance[]>>({});

// Non-persisted wallet state
export const profileAtom = atom<Record<string, any>>({});
export const pinnedItemsAtom = atom<any[]>([]);
export const chainNamesAtom = atomWithStorage<Record<string, string>>('wallet:chainNames', {}, safeLocalJSONStorage);
export const chainNameLookupCheckedAtAtom = atomWithStorage<Record<string, number>>('wallet:chainNames:checkedAt', {}, safeLocalJSONStorage);
/**
 * Display .chain name per account as the API resolves it (the linked preferred
 * name first), plus names the user just picked or claimed that the API has not
 * indexed yet. Overrides `chainNamesAtom`, which holds the newest owned name.
 */
export const preferredChainNamesAtom = atomWithStorage<PreferredChainNames>(
  'wallet:preferredChainNames',
  {},
  createJSONStorage<PreferredChainNames>(getSafeLocalStringStorage),
);
/** Profile display names (public_name from /api/profile). Used for author labels in feed. */
export const profileDisplayNamesAtom = atom<Record<string, string>>({});
export const verifiedUrlsAtom = atom<string[]>([]);
export const graylistedUrlsAtom = atom<string[]>([]);
export const tokenInfoAtom = atom<Record<string, { symbol: string; decimals: number }>>({});
export const wordRegistryAtom = atom<any[]>([]);
export const isHiddenContentAtom = atom<boolean>(true);
export const isNewAccountAtom = atom<boolean>(false);

// Wallet connection state (non-persisted, runtime only)
export const walletConnectedAtom = atom<boolean>(false);
export const connectingWalletAtom = atom<boolean>(false);
export const scanningForAccountsAtom = atom<boolean>(false);

/** `other-account`: the wallet answered, but has another account selected. */
export type ExternalSwitch = 'switched' | 'other-account' | 'not-found' | 'failed';
type WalletReconnect = {
  reconnect: () => Promise<unknown>;
  /** Without an address: to whichever other account the wallet has selected. */
  switchTo: (address?: string) => Promise<ExternalSwitch>;
};
/** Takes a saved session back through the app shell's connection, which outlives any screen. */
export const reconnectWalletAtom = atom<WalletReconnect>({
  reconnect: async () => null,
  switchTo: async (): Promise<ExternalSwitch> => 'failed',
});

/** The last reconnect found no wallet on this page: the extension is off or was removed. */
export const walletNotFoundAtom = atom<boolean>(false);

// Derived atoms
export const isConnectedAtom = atom((get) => get(addressAtom) !== null);
export const hasBalanceAtom = atom((get) => {
  const byAccount = get(balanceAtom);
  if (byAccount instanceof Promise) return false;
  if (typeof byAccount === 'number') return byAccount > 0;
  if (byAccount && typeof byAccount === 'object') {
    return Object.values(byAccount).some((n) => Number(n) > 0);
  }
  return false;
});

// New Atoms
// getOnInit: hydrate synchronously so the reconnection flow can tell a previously
// connected wallet session apart from a fresh visit on the very first render.
export const walletInfoAtom = atomWithStorage<WalletInfo | undefined>('wallet:walletInfo', undefined, safeLocalJSONStorage, { getOnInit: true });

export type ExternalAccount = { address: string; walletInfo?: WalletInfo };
/** The accounts of outside wallets used in this browser. Forgotten on log out. */
export const externalAccountsAtom = atomWithStorage<ExternalAccount[]>('wallet:externalAccounts', [], safeLocalJSONStorage, { getOnInit: true });
