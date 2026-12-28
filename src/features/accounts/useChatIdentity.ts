import { useAtomValue } from 'jotai';
import { useQuery } from '@tanstack/react-query';
import { useStoredChatKey } from '@/features/chat/hooks/useStoredChatKey';
import { derivedNpubFor } from '@/features/chat/identity/derived-npub';
import { toNpub } from '@/features/nostr-link/chat-setup';
import { fetchNostrLink } from '@/features/nostr-link/link-flow';
import { nostrLinksAtom } from '@/features/nostr-link/state';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { createIndexedDbVaultStore } from '@/features/wallet/vault-store';
import { isPasskeyDerived } from '@/features/wallet/wallet-lifecycle';
import { chatIdentity, type ChatIdentity, type SeedSource } from './chat-identity';

async function loadSeedSource(): Promise<SeedSource> {
  const record = await createIndexedDbVaultStore().load().catch(() => null);
  if (!record) return 'unknown';
  return isPasskeyDerived(record) ? 'passkey' : 'phrase';
}

/** How this wallet's seed was made; undefined while reading, and for wallets kept elsewhere. */
export function useSeedSource(address: string): SeedSource | undefined {
  return useQuery({
    queryKey: ['wallet-seed-source', address],
    queryFn: loadSeedSource,
    enabled: indexForAddress(address) !== null,
    // Only this browser is read, so it must work offline.
    networkMode: 'always',
  }).data;
}

export function useChatIdentity(address: string): ChatIdentity {
  const onDevice = indexForAddress(address) !== null;
  const { key } = useStoredChatKey(onDevice ? undefined : address);
  // Found or made on this page. The API can lag behind a new link.
  const seen = useAtomValue(nostrLinksAtom)[address];
  const { data, isError } = useQuery({
    queryKey: ['nostr-link', address],
    queryFn: () => fetchNostrLink(address),
    enabled: seen === undefined,
    staleTime: 60_000,
    retry: 1,
  });
  const seed = useSeedSource(address);
  const linked = seen === undefined ? data : seen;

  return chatIdentity({
    onDevice,
    linked: linked && toNpub(linked),
    failed: isError,
    stored: key,
    derived: derivedNpubFor(address),
    seed,
  });
}
