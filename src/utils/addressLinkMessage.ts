import i18n from '@/i18n';

export type AddressLinkIntent =
  | {
    action: 'link'; principal: string; provider: string; value: string; nonce: number;
  }
  | {
    action: 'unlink'; principal: string; provider: string; nonce: number;
  };

export const invalidLinkRequest = () => new Error(i18n.t('common.messages.invalidLinkRequest'));

function assertPart(part: unknown): asserts part is string {
  if (typeof part !== 'string' || part === '' || part.includes(':')) throw invalidLinkRequest();
}

// AddressLink and profile images share the same contract message format.
export function buildAddressLinkMessage(intent: AddressLinkIntent): string {
  const { nonce } = intent;
  if (!Number.isSafeInteger(nonce) || nonce < 0) throw invalidLinkRequest();
  assertPart(intent.principal);
  assertPart(intent.provider);
  if (intent.action === 'link') {
    assertPart(intent.value);
    return `link:${intent.principal}:${intent.provider}:${intent.value}:${nonce}`;
  }
  if (intent.action === 'unlink') return `unlink:${intent.principal}:${intent.provider}:${nonce}`;
  throw invalidLinkRequest();
}

// Account for wallets that trim whitespace or a BOM before signing.
export function isAddressLinkMessage(message: string): boolean {
  return /^\s*(un)?link:/.test(message);
}
