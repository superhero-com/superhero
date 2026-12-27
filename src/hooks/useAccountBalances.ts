import { useAtom } from 'jotai';
import {
  useEffect, useMemo, useCallback, useRef,
} from 'react';
import { toAe } from '@aeternity/aepp-sdk';
import {
  aex9BalancesAtom, balanceAtom, chainNamesAtom, type Aex9Balance,
} from '../atoms/walletAtoms';
import { useAeSdk } from './useAeSdk';
import { Decimal } from '../libs/decimal';
import { CONFIG } from '../config';

const ACCOUNT_DATA_TTL_MS = 30_000;
const accountLoadRequests = new Map<string, Promise<void>>();
const accountLastLoadedAt = new Map<string, number>();

const isWae = (balance: Aex9Balance) => balance.contract_id === CONFIG.DEX_WAE;

/** Base units as digits. The middleware sends null when the token's `balance()` gives `None`. */
function readAmount(amount: unknown): string | undefined {
  if (amount == null) return '0';
  if (typeof amount === 'string' && /^\d+$/.test(amount)) return amount;
  if (typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0) return String(amount);
  return undefined;
}

/** A middleware balance row, whose integers `int-as-string` made strings, decimals included. */
const toAex9Balance = (row: any): Aex9Balance | undefined => {
  const amount = readAmount(row.amount);
  if (amount === undefined) {
    console.warn('Skipping an AEX-9 balance whose amount is not an integer:', row);
    return undefined;
  }
  return {
    contract_id: row.contract_id,
    amount,
    decimals: Number(row.decimals),
    token_name: row.token_name,
    token_symbol: row.token_symbol,
  };
};

interface UseAccountBalancesOptions {
  enabled?: boolean;
}

export const useAccountBalances = (
  selectedAccount: string,
  { enabled = true }: UseAccountBalancesOptions = {},
) => {
  const { sdk } = useAeSdk();
  const [chainNames] = useAtom(chainNamesAtom);
  const [_balance, setBalance] = useAtom(balanceAtom);
  const [_aex9Balances, setAex9Balances] = useAtom(aex9BalancesAtom);

  const cached = _balance[selectedAccount];
  // Legacy numeric entries may have lost aettos. Wait for the SDK refresh in that case.
  const balanceAettos = typeof cached === 'string' || Number.isSafeInteger(cached) ? String(cached) : undefined;
  const balance = Number(cached || 0);
  const decimalBalance = useMemo(() => Decimal.from((toAe(balance ?? 0))), [balance]);

  const aex9Balances = useMemo(
    () => _aex9Balances[selectedAccount] || [],
    [_aex9Balances, selectedAccount],
  );

  // Use refs to store stable references and avoid recreating callbacks
  const sdkRef = useRef(sdk);
  const selectedAccountRef = useRef(selectedAccount);
  const balanceRef = useRef(_balance);
  const aex9BalancesRef = useRef(_aex9Balances);

  // Keep refs updated
  useEffect(() => {
    sdkRef.current = sdk;
    selectedAccountRef.current = selectedAccount;
    balanceRef.current = _balance;
    aex9BalancesRef.current = _aex9Balances;
  }, [sdk, selectedAccount, _balance, _aex9Balances]);

  const getAccountBalance = useCallback(async () => {
    const account = selectedAccountRef.current;
    if (!account || !sdkRef.current) return;
    const accountBalance = await sdkRef.current.getBalance(account as any);
    const exact = String(accountBalance);
    setBalance((prev) => (prev[account] === exact ? prev : { ...prev, [account]: exact }));
  }, [setBalance]);

  const loadAex9DataFromMdw = useCallback(async (
    url: string,
    items: Aex9Balance[] = [],
  ): Promise<Aex9Balance[]> => {
    // Check if url is already a full URL (absolute) or a relative path
    const fetchUrl = url.startsWith('http://') || url.startsWith('https://')
      ? url
      : `${CONFIG.MIDDLEWARE_URL}${url}`;
    const response = await fetch(fetchUrl);

    if (!response.ok) {
      throw new Error(`Failed to fetch AEX9 balances: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const loaded = items.concat(
      (data.data || []).flatMap((row: unknown) => toAex9Balance(row) ?? []),
    );

    if (data.next) {
      return loadAex9DataFromMdw(data.next, loaded);
    }
    return loaded;
  }, []);

  /** Stores the account's token balances. If the middleware fails, updates only WAE and throws. */
  const loadAccountAex9Balances = useCallback(async (): Promise<Aex9Balance[]> => {
    const account = selectedAccountRef.current;
    if (!account) return [];
    // Amounts past 2^53 (most 18-decimal balances) only survive JSON as strings.
    const url = `/v2/aex9/account-balances/${account}?limit=100&int-as-string=true`;
    const readWae = async (): Promise<Aex9Balance> => {
      const { getTokenBalance } = await import('../libs/dex');
      return {
        contract_id: CONFIG.DEX_WAE,
        amount: (await getTokenBalance(sdkRef.current, CONFIG.DEX_WAE, account)).toString(),
        decimals: 18,
        token_name: 'Wrapped AE',
        token_symbol: 'WAE',
      };
    };

    let listed: Aex9Balance[];
    try {
      listed = await loadAex9DataFromMdw(url, []);
    } catch (error) {
      // Part of a list would show missing tokens as 0, so keep the last full one; WAE is on chain.
      const wae = await readWae();
      setAex9Balances((prev) => ({
        ...prev, [account]: [...(prev[account] ?? []).filter((b) => !isWae(b)), wae],
      }));
      throw error;
    }

    // Only fetch WAE separately if it's not in the middleware response
    // This eliminates an unnecessary blockchain call when WAE is already present
    const balances = listed.some(isWae) ? listed : [...listed, await readWae()];

    setAex9Balances((prev) => ({
      ...prev, [account]: balances,
    }));
    return balances;
  }, [loadAex9DataFromMdw, setAex9Balances]);

  const loadAccountData = useCallback(async ({ force = false }: { force?: boolean } = {}) => {
    const account = selectedAccountRef.current;
    if (!account) return;

    const cachedBalance = balanceRef.current[account];
    const cachedAex9 = aex9BalancesRef.current[account];
    const hasCachedData = cachedBalance != null && Array.isArray(cachedAex9);
    const lastLoadedAt = accountLastLoadedAt.get(account) || 0;
    const isFresh = hasCachedData && Date.now() - lastLoadedAt < ACCOUNT_DATA_TTL_MS;

    if (!force && isFresh) return;

    // When not forcing, coalesce with in-flight request to avoid duplicate network calls.
    // When forcing (e.g. after a tx), always run a fresh load so the user sees updated balances.
    const inFlightRequest = accountLoadRequests.get(account);
    if (!force && inFlightRequest) {
      await inFlightRequest;
      return;
    }

    const request = (async () => {
      await getAccountBalance();
      try {
        await loadAccountAex9Balances();
      } catch (error) {
        // AE and WAE are fresh, so the wrap form still works; the rest is read again next time.
        console.warn('Kept the last token balances:', error);
        accountLastLoadedAt.delete(account);
        return;
      }
      accountLastLoadedAt.set(account, Date.now());
    })();

    const cleanup = () => {
      if (accountLoadRequests.get(account) === request) {
        accountLoadRequests.delete(account);
      }
    };

    accountLoadRequests.set(account, request);
    try {
      await request;
    } finally {
      cleanup();
    }
  }, [getAccountBalance, loadAccountAex9Balances]);

  // Store loadAccountData in a ref to avoid including it in effect dependencies
  const loadAccountDataRef = useRef(loadAccountData);
  useEffect(() => {
    loadAccountDataRef.current = loadAccountData;
  }, [loadAccountData]);

  // Automatically reload account data when the selected account changes
  // Only depend on selectedAccount to avoid infinite loops
  useEffect(() => {
    if (enabled && selectedAccount) {
      loadAccountDataRef.current();
    }
  }, [enabled, selectedAccount]);

  return {
    selectedAccount,
    chainNames,
    balance,
    balanceAettos,
    decimalBalance,
    aex9Balances,
    loadAccountData,
    loadAccountAex9Balances,
  };
};
