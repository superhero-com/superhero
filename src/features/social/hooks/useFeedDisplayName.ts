import { atom, useAtomValue } from 'jotai';
import { useMemo } from 'react';
import { chainNamesAtom, profileDisplayNamesAtom } from '@/atoms/walletAtoms';

// Share a single lookup across previews instead of building a set per linkified
// body and per ancestor. Rows without potential mentions skip the subscription.
const knownNames = atom((get) => new Set(
  Object.values(get(chainNamesAtom) ?? {}).map((name) => name?.toLowerCase()),
));
const emptyNames = atom(new Set<string>());

export function useKnownChainNames(needed: boolean) {
  return useAtomValue(needed ? knownNames : emptyNames);
}

// A feed row only needs to rerender when this particular name changes.
export function useFeedDisplayName(address?: string) {
  const name = useMemo(() => atom((get) => {
    if (!address) return '';
    return (get(profileDisplayNamesAtom)?.[address] ?? get(chainNamesAtom)?.[address] ?? '').trim();
  }), [address]);
  return useAtomValue(name);
}
