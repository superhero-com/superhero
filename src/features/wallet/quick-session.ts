import type { AccountBase } from '@aeternity/aepp-sdk';
import { deriveSigner } from './derivation';
import { unlockVault } from './vault-record';
import { quickCost } from './quick-policy';
import {
  QUICK_MS, type QuickAction, type QuickGrant, type QuickResponse,
} from './quick-budget';

// Worker only. Never capture the grant, its unlock factor, or the seed in the
// signing closure. The sole operation available after opening is a checked tx.
function session(account: AccountBase, networkId: string, expiresAt: number, budget: bigint) {
  const opened = Date.now();
  const deadline = performance.now() + Math.min(QUICK_MS, expiresAt - opened);
  const expired = () => Date.now() < opened
    || Date.now() >= expiresAt || performance.now() >= deadline;
  let remaining = budget;

  return async ({ tx, intent }: QuickAction): Promise<QuickResponse> => {
    if (expired()) return { kind: 'closed' };
    const cost = quickCost(tx, intent, account.address, networkId);
    if (cost === null || cost <= 0n || cost > remaining) return { kind: 'review' };
    // Reserve synchronously. Concurrent messages cannot use the same allowance.
    // Never refund on failure or node rejection: a signed tx may still be valid.
    remaining -= cost;
    const signed = await account.signTransaction(tx, { networkId });
    return expired() ? { kind: 'closed' } : { kind: 'signed', remaining, signed };
  };
}

export async function openQuickSession(grant: QuickGrant, first: QuickAction) {
  const {
    address, index, networkId, limit, expiresAt, record, factorId, kek,
  } = grant;
  const cost = quickCost(first.tx, first.intent, address, networkId);
  if (cost === null || cost <= 0n || cost >= limit
    || expiresAt <= Date.now() || expiresAt > Date.now() + QUICK_MS) {
    throw new Error('Invalid quick approval');
  }
  const { mnemonic } = await unlockVault(record, factorId, kek);
  const account = deriveSigner(mnemonic, index);
  if (account.address !== address || Date.now() >= expiresAt) throw new Error('Wallet changed');
  const remaining = limit - cost;
  return { sign: session(account, networkId, expiresAt, remaining), remaining };
}
