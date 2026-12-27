import type { Encoded } from '@aeternity/aepp-sdk';
import type { QuickIntent } from './quick-policy';
import type { VaultRecord } from './vault-record';

export const QUICK_MINUTES = 15;
export const QUICK_MS = QUICK_MINUTES * 60_000;
const UNIT = 10n ** 18n;

// Never send a threshold or a remaining balance through floating point.
export function parseQuickLimit(input: string): bigint | null {
  const text = input.trim();
  if (!/^(?:\d{1,18}(?:\.\d{0,18})?|\.\d{1,18})$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const result = BigInt(whole || '0') * UNIT + BigInt(fraction.padEnd(18, '0'));
  return result > 0n ? result : null;
}

export function decimalAe(value: bigint) {
  const fraction = (value % UNIT).toString().padStart(18, '0').replace(/0+$/, '');
  return `${value / UNIT}${fraction ? `.${fraction}` : ''}`;
}

export interface QuickAction {
  tx: Encoded.Transaction;
  intent: QuickIntent;
}

export interface QuickGrant {
  address: string;
  networkId: string;
  index: number;
  limit: bigint;
  expiresAt: number;
  record: VaultRecord;
  factorId: string;
  kek: CryptoKey;
}

export type QuickRequest =
  | { kind: 'open'; grant: QuickGrant; first: QuickAction }
  | { kind: 'sign'; action: QuickAction };

export type QuickResponse =
  | { kind: 'ready'; remaining: bigint }
  | { kind: 'signed'; remaining: bigint; signed: Encoded.Transaction }
  | { kind: 'review' }
  | { kind: 'closed' };
