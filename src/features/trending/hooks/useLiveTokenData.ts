import {
  useCallback, useEffect, useEffectEvent, useSyncExternalStore,
} from 'react';
import { type Query, type QueryClient, useQueryClient } from '@tanstack/react-query';
import type { TokenDto } from '@/api/generated';
import WebSocketClient from '@/libs/WebSocketClient';
import { toTokenLookupParam } from '@/utils/address';

export interface ILiveTokenData {
  token: TokenDto | null | undefined;
  lookup?: string;
  onUpdate?: (token: TokenDto) => void;
}

const SECONDARY_REFETCH_THROTTLE_MS = 15_000;
const TOKEN_LOOKUP_CACHE_MS = 3_000;
const lastSecondaryRefetch = new WeakMap<QueryClient, Map<string, number>>();
const TOKEN_LOOKUP_QUERY = 'TokensService.findByAddress';
const lookupKey = (lookup: string) => [TOKEN_LOOKUP_QUERY, lookup];

function isSameSale(data: unknown, saleAddress: string, networkId?: string): data is TokenDto {
  const token = data as Partial<TokenDto> | undefined | null;
  return token?.sale_address === saleAddress && token?.network_id === networkId;
}

export function useLiveTokenData({ token, lookup, onUpdate }: ILiveTokenData) {
  const queryClient = useQueryClient();
  const queryCache = queryClient.getQueryCache();
  const saleAddress = token?.sale_address;
  const networkId = token?.network_id;
  const tokenAddress = token?.address;
  const symbol = token?.symbol;
  const name = token?.name;
  const activeLookup = lookup || symbol || saleAddress;
  const subscribe = useCallback(
    (listener: () => void) => queryCache.subscribe(({ query }) => {
      if (query.queryKey[0] === TOKEN_LOOKUP_QUERY && query.queryKey[1] === activeLookup) {
        listener();
      }
    }),
    [queryCache, activeLookup],
  );
  const getTokenSnapshot = useCallback(() => {
    if (!saleAddress || !activeLookup) return token;
    const cached = queryClient.getQueryData<TokenDto>(lookupKey(activeLookup));
    return isSameSale(cached, saleAddress, networkId) ? cached : token;
  }, [queryClient, activeLookup, saleAddress, networkId, token]);
  const tokenData = useSyncExternalStore(subscribe, getTokenSnapshot, getTokenSnapshot);
  const readToken = useEffectEvent(getTokenSnapshot);
  const notifyUpdate = useEffectEvent((updated: TokenDto) => onUpdate?.(updated));

  useEffect(() => {
    if (!saleAddress || !activeLookup) return undefined;

    const aliases = new Set([saleAddress, activeLookup]);
    if (symbol) aliases.add(symbol);
    if (name) aliases.add(name);
    if (tokenAddress) aliases.add(tokenAddress);
    const normalizedAliases = new Set(Array.from(aliases, toTokenLookupParam));
    const superseded = new WeakSet<Query>();
    const fetchStartedAt = new WeakMap<Query, number>();
    const pushedAt = new Map<keyof TokenDto, number>();
    let lastPublished: TokenDto | undefined;
    // When the request behind the last published REST response started.
    let publishedFrom = Number.NEGATIVE_INFINITY;
    const matchesAlias = (query: Query) => {
      const [kind, param] = query.queryKey;
      if (kind !== TOKEN_LOOKUP_QUERY || typeof param !== 'string') return false;

      const cached = query.state.data as TokenDto | undefined;
      return cached?.sale_address
        ? isSameSale(cached, saleAddress, networkId)
        : normalizedAliases.has(toTokenLookupParam(param));
    };
    const findAliases = () => queryCache.findAll({ predicate: matchesAlias });
    const publish = (updated: TokenDto, matching: Query[], source?: unknown) => {
      lastPublished = updated;
      const targets = new Set(aliases);
      matching.forEach(({ queryKey }) => {
        targets.add(String(queryKey[1]));
      });
      targets.forEach((param) => {
        if (param === source) return;
        const key = lookupKey(param);
        const cached = queryClient.getQueryData<TokenDto>(key);
        if (!cached?.sale_address || isSameSale(cached, saleAddress, networkId)) {
          queryClient.setQueryData(key, updated);
        }
      });
    };

    const stopWatchingRest = queryCache.subscribe((event) => {
      const { query } = event;
      if (event.type !== 'updated' || query.queryKey[0] !== TOKEN_LOOKUP_QUERY) return;
      if (event.action.type === 'fetch') {
        superseded.delete(query);
        fetchStartedAt.set(query, Date.now());
      }
      if (event.action.type !== 'success' || event.action.manual) return;
      if (superseded.delete(query) && lastPublished) {
        // A resolved request can still reach the cache after cancellation.
        queryClient.setQueryData(query.queryKey, lastPublished);
        return;
      }

      const response = query.state.data;
      if (!isSameSale(response, saleAddress, networkId)) return;
      const startedAt = fetchStartedAt.get(query) ?? Number.NEGATIVE_INFINITY;
      if (lastPublished && startedAt < publishedFrom) {
        // Another alias answered a later request first; this one would take the page backward.
        queryClient.setQueryData(query.queryKey, lastPublished);
        return;
      }
      publishedFrom = startedAt;
      const previous = lastPublished;
      // The REST cache can return pre-push values even for requests started after a push.
      const protectedFields = previous ? Array.from(pushedAt)
        .filter(([field, time]) => startedAt < time + TOKEN_LOOKUP_CACHE_MS
          && response[field] !== previous[field])
        .map(([field]) => [field, previous[field]]) : [];
      const updated = protectedFields.length
        ? { ...response, ...Object.fromEntries(protectedFields) }
        : response;
      publish(updated, findAliases(), updated === response ? query.queryKey[1] : undefined);
    });

    let active = true;
    const unsubscribe = WebSocketClient.subscribeForTokenUpdates(saleAddress, ({ data }) => {
      if (!active || !data) return;
      const current = readToken();
      if (!isSameSale(current, saleAddress, networkId)) return;
      if ((data.sale_address && data.sale_address !== saleAddress)
        || (data.network_id && data.network_id !== networkId)) return;

      const now = Date.now();
      const updated = { ...current, ...data };
      (Object.keys(data) as (keyof TokenDto)[]).forEach((field) => pushedAt.set(field, now));
      const matching = findAliases();
      matching.forEach((query) => {
        if (query.state.fetchStatus === 'idle') return;
        superseded.add(query);
        query.cancel({ revert: true });
      });
      publish(updated, matching);
      notifyUpdate(updated);

      let lastRefetchBySale = lastSecondaryRefetch.get(queryClient);
      if (!lastRefetchBySale) {
        lastRefetchBySale = new Map();
        lastSecondaryRefetch.set(queryClient, lastRefetchBySale);
      }
      const saleKey = JSON.stringify([networkId, saleAddress]);
      const lastRefetch = lastRefetchBySale.get(saleKey);
      if (lastRefetch !== undefined && now - lastRefetch < SECONDARY_REFETCH_THROTTLE_MS) return;
      lastRefetchBySale.set(saleKey, now);

      queryClient.refetchQueries({ queryKey: ['TokensService.listTokenRankings', saleAddress] });
      queryClient.refetchQueries({ queryKey: ['TokensService.getHolders', saleAddress] })
        .then(() => {
          if (active && isSameSale(readToken(), saleAddress, networkId)) {
            return queryClient.refetchQueries({
              queryKey: lookupKey(activeLookup), exact: true, type: 'active',
            });
          }
          return undefined;
        });
    });

    return () => {
      active = false;
      unsubscribe();
      stopWatchingRest();
    };
  }, [saleAddress, networkId, tokenAddress, symbol, name, activeLookup, queryClient, queryCache]);

  return { tokenData };
}
