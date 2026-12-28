import { useAtomValue } from 'jotai';
import { useQueries } from '@tanstack/react-query';
import { useAccountSwitch } from '@/features/accounts/useAccountSwitch';
import { fetchNostrLink } from '@/features/nostr-link/link-flow';
import { nostrLinksAtom } from '@/features/nostr-link/state';
import { useChatKeyAddresses } from './useChatKeyAddresses';

/** The wallets of this browser, split by whether they have a chat account. */
export function useChatAccounts() {
  const accountSwitch = useAccountSwitch();
  const { accounts } = accountSwitch;
  const saved = useChatKeyAddresses();
  const seen = useAtomValue(nostrLinksAtom);
  const checks = useQueries({
    queries: accounts.map(({ address }) => ({
      queryKey: ['nostr-link', address],
      queryFn: () => fetchNostrLink(address),
      staleTime: 60_000,
      retry: 1,
    })),
  });
  /** Undefined until checked. */
  const hasChat = accounts.map(({ address }, index) => {
    if (saved.includes(address)) return true;
    const link = seen[address] === undefined ? checks[index].data : seen[address];
    return link === undefined ? undefined : !!link;
  });

  return {
    ...accountSwitch,
    withChat: accounts.filter((_, index) => hasChat[index]),
    withoutChat: accounts.filter((_, index) => hasChat[index] === false),
  };
}
