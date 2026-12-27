import { AccountsService } from '@/api/generated/services/AccountsService';
import { SuperheroApi } from '@/api/backend';
import { knownChainName } from '@/utils/chainNames';

/**
 * True when the account owns a .chain name, false when it owns none, and null
 * when the lookup must be retried.
 */
export async function accountHasChainName(address: string): Promise<boolean | null> {
  try {
    const names = await AccountsService.getChainNamesForAddresses({
      addresses: address,
    }) as Record<string, string | null> | null;
    if (!names || !Object.hasOwn(names, address)) return null;
    return names[address] === null ? false : knownChainName(names[address]) || null;
  } catch {
    return null;
  }
}

export type NameLookup = 'pick' | 'waiting' | 'named' | 'error';

/** An earlier claim may still be in flight after signing, disconnecting or refreshing.
 * Only an existing name or a confirmed registration can complete the step. */
export async function lookupNameStep(address: string): Promise<NameLookup> {
  const hasName = await accountHasChainName(address);
  if (hasName === null) return 'error';
  if (hasName) return 'named';
  const claim = await SuperheroApi.getChainNameClaimStatus(address).catch(() => null);
  if (!claim?.status) return 'error';
  if (claim.status === 'completed') return knownChainName(claim.name) ? 'named' : 'error';
  if (claim.status === 'not_started' || claim.status === 'failed') return 'pick';
  return ['pending', 'preclaimed', 'claimed'].includes(claim.status) ? 'waiting' : 'error';
}
