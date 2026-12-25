import { useAtom, useAtomValue, useStore } from 'jotai';
import { selectAtom } from 'jotai/utils';
import {
  useCallback, useEffect, useMemo, useState,
} from 'react';
import { AccountsService } from '../api/generated/services/AccountsService';
import { activeAccountAtom } from '../atoms/accountAtoms';
import {
  chainNameLookupCheckedAtAtom,
  chainNamesAtom,
  preferredChainNamesAtom,
} from '../atoms/walletAtoms';
import { CURRENT_NETWORK } from '../utils/constants';
import {
  currentPreferredChainName,
  isPreferredChainNamePending,
  mergeServerChainName,
} from '../utils/preferredChainName';

const CHAIN_NAME_REFRESH_INTERVAL = 1000 * 60 * 60; // 1 hour
const CHAIN_NAME_RETRY_INTERVAL = 1000 * 60 * 5; // 5 minutes
const BATCH_DEBOUNCE_MS = 80;
// Matches the backend's per-request cap (GET /api/accounts/chain-names).
const CHAIN_NAMES_BATCH_SIZE = 25;
const MIDDLEWARE_NAMES_PATH = '/v3/names';

const AK_ADDRESS_RE = /^ak_[1-9A-HJ-NP-Za-km-z]{48,56}$/;

type MiddlewareName = {
  name?: string | null;
  pointers?: Array<{
    id?: string | null;
    key?: string | null;
  }> | null;
};

function normalizeChainName(name: unknown): string {
  const value = String(name || '').trim();
  return value.toLowerCase().endsWith('.chain') ? value : '';
}

function isValidAkAddress(address: string): boolean {
  return AK_ADDRESS_RE.test(address);
}

function getPointedAccount(name: MiddlewareName): string {
  const pointer = (name.pointers || []).find((item) => item?.key === 'account_pubkey');
  const address = String(pointer?.id || '').trim();
  return isValidAkAddress(address) ? address : '';
}

function normalizeAccountAddress(accountAddress?: string | null): string {
  return String(accountAddress || '').trim();
}

// ---------------------------------------------------------------------------
// Batched fetch queue — collects addresses over BATCH_DEBOUNCE_MS, then
// resolves them all via the backend's batch endpoint (chunked to its
// <=25-address cap). Deduplicates in-flight requests and prevents duplicate
// scheduling.
// ---------------------------------------------------------------------------

type Store = ReturnType<typeof useStore>;

// Each waiting address, with the store its result goes to.
let batchQueue = new Map<string, Store>();
let batchTimer: ReturnType<typeof setTimeout> | null = null;
const inflightAddresses = new Set<string>();

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

// Resolves chain names for many addresses via the backend's batch endpoint
// (one request per <=25 addresses) instead of one middleware request per
// address — this is called for every author in a feed page, so batching it
// is the difference between 1 request and N requests per page.
async function fetchChainNamesBatch(addresses: string[]): Promise<Map<string, string>> {
  const results = new Map<string, string>();
  await Promise.all(chunk(addresses, CHAIN_NAMES_BATCH_SIZE).map(async (batch) => {
    try {
      const resp = await AccountsService.getChainNamesForAddresses({
        addresses: batch.join(','),
      }) as Record<string, string | null>;
      batch.forEach((addr) => {
        results.set(addr, normalizeChainName(resp?.[addr]));
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.debug('[useChainName] batch lookup failed for', batch, err);
    }
  }));
  return results;
}

async function fetchAddressByChainName(
  chainNameInput: string,
  signal?: AbortSignal,
): Promise<string> {
  const chainName = normalizeChainName(chainNameInput);
  if (!chainName) return '';

  const middlewareUrl = CURRENT_NETWORK.middlewareUrl.replace(/\/$/, '');
  const res = await fetch(
    `${middlewareUrl}${MIDDLEWARE_NAMES_PATH}/${encodeURIComponent(chainName)}`,
    signal ? { signal } : undefined,
  );
  if (res.status === 404) return '';
  if (!res.ok) throw new Error(`Middleware name request failed with ${res.status}`);

  const payload = await res.json() as MiddlewareName & { active?: boolean | null };
  if (!payload?.active || normalizeChainName(payload.name).toLowerCase() !== chainName.toLowerCase()) return '';
  return getPointedAccount(payload);
}

/** Sets each map once per batch: atomWithStorage rewrites the whole map to storage on every set. */
function storeLookupResults(store: Store, addresses: string[], results: Map<string, string>) {
  const now = Date.now();
  const retryAt = now - CHAIN_NAME_REFRESH_INTERVAL + CHAIN_NAME_RETRY_INTERVAL;
  store.set(chainNameLookupCheckedAtAtom, {
    ...store.get(chainNameLookupCheckedAtAtom),
    ...Object.fromEntries(addresses.map((addr) => [addr, results.has(addr) ? now : retryAt])),
  });

  const found = addresses.filter((addr) => results.has(addr));
  const chainNames = store.get(chainNamesAtom);
  const changed = found.filter((addr) => (chainNames[addr] || '') !== results.get(addr));
  if (changed.length) {
    const next = { ...chainNames };
    changed.forEach((addr) => {
      const name = results.get(addr);
      if (name) next[addr] = name;
      else delete next[addr];
    });
    store.set(chainNamesAtom, next);
  }

  // An account that owns no name has no preferred one either. The active
  // account's entry is left to its sync, which reads the account directly.
  const activeAccount = store.get(activeAccountAtom);
  const preferred = store.get(preferredChainNamesAtom);
  const outdated = found.filter((addr) => (
    !results.get(addr) && addr !== activeAccount
    && preferred[addr] && !isPreferredChainNamePending(preferred[addr])
  ));
  if (outdated.length) {
    const next = { ...preferred };
    outdated.forEach((addr) => { delete next[addr]; });
    store.set(preferredChainNamesAtom, next);
  }
}

function flushBatch() {
  batchTimer = null;
  const queue = batchQueue;
  batchQueue = new Map();
  const addresses = [...queue.keys()];

  addresses.forEach((addr) => inflightAddresses.add(addr));

  fetchChainNamesBatch(addresses).then((results) => {
    addresses.forEach((addr) => inflightAddresses.delete(addr));
    new Set(queue.values()).forEach((store) => storeLookupResults(
      store,
      addresses.filter((addr) => queue.get(addr) === store),
      results,
    ));
  });
}

function scheduleLookup(address: string, store: Store) {
  if (inflightAddresses.has(address) || batchQueue.has(address)) return;

  batchQueue.set(address, store);
  if (batchTimer === null) {
    batchTimer = setTimeout(flushBatch, BATCH_DEBOUNCE_MS);
  }
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export function useEnsureChainName(accountAddress?: string | null) {
  const store = useStore();
  const normalizedAddress = normalizeAccountAddress(accountAddress);

  const checkedAtSelector = useMemo(
    () => selectAtom(
      chainNameLookupCheckedAtAtom,
      (all) => all[normalizedAddress] || 0,
    ),
    [normalizedAddress],
  );
  const lastCheckedAt = useAtomValue(checkedAtSelector);

  useEffect(() => {
    if (!normalizedAddress || !isValidAkAddress(normalizedAddress)) return;
    if (Date.now() - lastCheckedAt <= CHAIN_NAME_REFRESH_INTERVAL) return;
    scheduleLookup(normalizedAddress, store);
  }, [normalizedAddress, lastCheckedAt, store]);
}

export function useChainName(accountAddress: string, options?: { lookup?: boolean }) {
  const normalizedAddress = normalizeAccountAddress(accountAddress);
  const chainNames = useAtomValue(chainNamesAtom);
  const preferredNames = useAtomValue(preferredChainNamesAtom);
  const activeAccount = useAtomValue(activeAccountAtom);
  // The batch lookup returns the newest name the account owns; the name the
  // user picked as preferred (or just claimed) wins over it when known.
  const chainName = useMemo(
    () => currentPreferredChainName(
      preferredNames[normalizedAddress],
      !!normalizedAddress && normalizedAddress === activeAccount,
    ) || chainNames[normalizedAddress],
    [activeAccount, chainNames, preferredNames, normalizedAddress],
  );
  useEnsureChainName(options?.lookup === false ? undefined : normalizedAddress);

  return { chainName };
}

type PostWithSender = {
  sender_address?: string | null;
  sender?: {
    address?: string | null;
    public_name?: string | null;
  } | null;
};

export function useStorePostSenderChainNames(posts: Array<PostWithSender | null | undefined>) {
  const store = useStore();

  useEffect(() => {
    const names = posts.reduce<Record<string, string>>((acc, post) => {
      const address = String(post?.sender?.address || post?.sender_address || '').trim();
      const name = normalizeChainName(post?.sender?.public_name);
      if (address && name) acc[address] = name;
      return acc;
    }, {});
    const entries = Object.entries(names);
    if (!entries.length) return;

    // This runs after every render of every feed item, so each map is read first
    // and set only when it changed.
    const now = Date.now();
    const chainNames = store.get(chainNamesAtom);
    if (entries.some(([address, name]) => chainNames[address] !== name)) {
      store.set(chainNamesAtom, { ...chainNames, ...names });
    }
    const checkedAt = store.get(chainNameLookupCheckedAtAtom);
    const due = entries.filter(([address]) => (
      !checkedAt[address] || now - checkedAt[address] > CHAIN_NAME_REFRESH_INTERVAL
    ));
    if (due.length) {
      const next = { ...checkedAt };
      due.forEach(([address]) => { next[address] = now; });
      store.set(chainNameLookupCheckedAtAtom, next);
    }
    // `public_name` is the name the API displays for the sender, which is the
    // preferred name when one is linked.
    const preferred = store.get(preferredChainNamesAtom);
    const nextPreferred = entries.reduce((acc, [address, name]) => {
      if (isPreferredChainNamePending(acc[address], now)) return acc;
      const server = { name: name.toLowerCase(), linked: null };
      const merged = mergeServerChainName(acc, address, server, now);
      const seenAt = merged[address]?.seenAt ?? 0;
      // An unchanged name is re-stamped only hourly.
      if (merged === acc && now - seenAt < CHAIN_NAME_REFRESH_INTERVAL) return acc;
      return { ...merged, [address]: { ...merged[address], seenAt: now } };
    }, preferred);
    if (nextPreferred !== preferred) store.set(preferredChainNamesAtom, nextPreferred);
  }, [posts, store]);
}

export function useAddressByChainName(chainNameInput?: string) {
  const [chainNames, setChainNames] = useAtom(chainNamesAtom);
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // True only once the middleware answered that no active name points anywhere,
  // never while loading or after a failed request.
  const [notFound, setNotFound] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const chainName = normalizeChainName(chainNameInput);
  const chainNameKey = chainName.toLowerCase();

  const cachedAddress = useMemo(() => {
    if (!chainNameKey) return null;
    const match = Object.entries(chainNames).find(
      ([, name]) => ((name as string) || '').toLowerCase() === chainNameKey,
    );
    return match ? match[0] : null;
  }, [chainNames, chainNameKey]);

  useEffect(() => {
    if (!chainName || cachedAddress) {
      setResolvedAddress(null);
      setNotFound(false);
      setFailed(false);
      setIsLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setResolvedAddress(null);
    setNotFound(false);
    setFailed(false);
    setIsLoading(true);
    fetchAddressByChainName(chainName, controller.signal)
      .then((address) => {
        if (!address) {
          setResolvedAddress(null);
          setNotFound(true);
          return;
        }
        setResolvedAddress(address);
        setChainNames((prev) => (
          prev[address] === chainNameKey ? prev : { ...prev, [address]: chainNameKey }
        ));
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setResolvedAddress(null);
          setFailed(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [attempt, cachedAddress, chainName, chainNameKey, setChainNames]);

  return {
    address: cachedAddress || resolvedAddress,
    isLoading,
    notFound: !cachedAddress && notFound,
    failed: !cachedAddress && failed,
    retry,
  };
}
