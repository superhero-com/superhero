import { useQuery } from '@tanstack/react-query';
import { AccountsService } from '@/api/generated';
import { getLinkedXUsername } from '@/api/backend';
import { usePendingXLinkChange } from '@/hooks/useXLinkChanges';
import { effectiveXLink, type PendingXLinkChange } from '@/utils/confirmedXLink';

export type XAccount =
  | { state: 'loading' | 'none' | 'error' }
  | { state: 'linked'; username: string }
  | { state: 'pending'; change: PendingXLinkChange };

/** The X account of a wallet, as its profile shows it. */
export function useXAccount(address: string | undefined): XAccount & { retry: () => void } {
  // Also renders again once a link or unlink has settled.
  const change = usePendingXLinkChange(address);
  const query = useQuery({
    queryKey: ['AccountsService.getAccount', address],
    queryFn: () => AccountsService.getAccount({ address: address! }) as any,
    enabled: !!address,
    staleTime: 60_000,
  });
  const retry = () => { query.refetch(); };
  if (change) return { state: 'pending', change, retry };
  const loaded = getLinkedXUsername(query.data as any);
  const { username } = effectiveXLink(address ?? '', { linked: !!loaded, username: loaded });
  if (username) return { state: 'linked', username, retry };
  // An account the API has not seen yet has no X account either.
  if (query.error && (query.error as { status?: number }).status !== 404) return { state: 'error', retry };
  return { state: query.isPending ? 'loading' : 'none', retry };
}
