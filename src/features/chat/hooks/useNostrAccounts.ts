/**
 * useNostrAccounts — reverse-resolve nostr pubkeys → the æternity accounts that
 * linked them, so chat surfaces can show the AE identity (chain name / `ak_`
 * address) instead of a raw hex pubkey. Ported from
 * `superhero-app/src/features/chat/hooks/useNostrAccounts.ts`.
 *
 * One batched `GET /api/accounts/by-nostr` (generated `AccountsService`), cached
 * on the sorted pubkey set. `labelFor` applies "chain name → `ak_` → fallback".
 */
import { useCallback, useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';

import { AccountsService } from '@/api/generated';
import { formatAddress, isAccountAddress } from '@/utils/address';
import type { NostrAccountRefDto } from '@/api/generated';

export interface UseNostrAccountsResult {
  byPubkey: Record<string, NostrAccountRefDto>;
  accountFor: (pubkey: string) => NostrAccountRefDto | undefined;
  labelFor: (pubkey: string, fallback: string) => string;
  isLoading: boolean;
}

const accountQuery = (keys: string[]) => ({
  queryKey: ['nostr-accounts', keys],
  queryFn: async () => {
    const rows = await AccountsService.resolveByNostr({ pubkeys: keys.join(',') });
    return rows.filter((row) => isAccountAddress(row.address)
      && keys.includes(row.nostr_pubkey?.toLowerCase()))
      .map((row) => ({
        ...row,
        chain_name: row.chain_name?.trim().toLowerCase().endsWith('.chain')
          ? row.chain_name.trim() : null,
      }));
  },
  staleTime: 1000 * 60 * 5,
});

// Reuse identities looked up by open threads for inbox display and search.
// Reading the inbox must not send a list of private contacts to the API.
export function useCachedChatAccounts(pubkeys: string[]) {
  return useQueries({
    queries: pubkeys.map((key) => ({ ...accountQuery([key.toLowerCase()]), enabled: false })),
    combine: (queries) => {
      const accounts: Record<string, NostrAccountRefDto> = {};
      queries.forEach(({ data }, i) => {
        const key = pubkeys[i];
        const match = data?.find((ref) => ref.nostr_pubkey.toLowerCase() === key.toLowerCase());
        if (match) accounts[key] = match;
      });
      return accounts;
    },
  });
}

export function useNostrAccounts(pubkeys: string[]): UseNostrAccountsResult {
  const keys = useMemo(
    () => Array.from(new Set(pubkeys.map((p) => p.trim().toLowerCase()).filter(Boolean))).sort(),
    [pubkeys],
  );

  const query = useQuery({
    ...accountQuery(keys),
    enabled: keys.length > 0,
  });

  const byPubkey = useMemo(() => {
    const out: Record<string, NostrAccountRefDto> = {};
    (query.data ?? []).forEach((ref) => {
      if (ref.nostr_pubkey) out[ref.nostr_pubkey.toLowerCase()] = ref;
    });
    return out;
  }, [query.data]);

  const accountFor = useCallback(
    (pubkey: string) => byPubkey[pubkey?.toLowerCase()],
    [byPubkey],
  );

  const labelFor = useCallback((pubkey: string, fallback: string) => {
    const ref = byPubkey[pubkey?.toLowerCase()];
    if (ref?.chain_name) return ref.chain_name;
    if (ref?.address) return formatAddress(ref.address);
    return fallback;
  }, [byPubkey]);

  return {
    byPubkey, accountFor, labelFor, isLoading: query.isLoading,
  };
}
