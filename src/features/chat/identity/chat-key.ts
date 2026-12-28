/**
 * The chat key of an account, wherever it lives: derived from the seed when the wallet is on
 * this device, otherwise the encrypted key saved for that wallet.
 */
import { createIndexedDbVaultStore } from '@/features/wallet/vault-store';
import { requestUnlock } from '@/features/wallet/unlock-broker';
import { indexForAddress } from '@/features/wallet/manifest-store';
import type { SigningContext } from '@/features/wallet/inline-signer';
import type { UserKeys } from '../core/types';
import { requestChatPassword } from './chat-key-prompt';
import { loadChatKey } from './chat-key-store';
import { rememberDerivedNpub } from './derived-npub';

/** This wallet has no chat key on this device yet: set one up or import it. */
export class ChatKeyMissingError extends Error {
  constructor() {
    super('This wallet has no chat key on this device.');
  }
}

export interface ResolveChatKeyOptions {
  /** Names the grant in the wallet's unlock prompt. */
  context: SigningContext;
  /** Throws when the caller no longer wants the key; checked before the user is asked. */
  assertCurrent?: () => void;
}

export async function resolveChatKey(
  address: string,
  { context, assertCurrent }: ResolveChatKeyOptions,
): Promise<UserKeys> {
  const accountIndex = indexForAddress(address);
  if (accountIndex === null) {
    const stored = await loadChatKey(address);
    assertCurrent?.();
    if (!stored) throw new ChatKeyMissingError();
    return requestChatPassword(stored);
  }

  const [record, { deriveNostrIdentity }] = await Promise.all([
    createIndexedDbVaultStore().load(),
    import('@/features/wallet/nostr-key'),
  ]);
  assertCurrent?.();
  if (!record) throw new Error('This wallet is not on this device any more.');
  const keys = await deriveNostrIdentity(record, (r) => requestUnlock(r, context), accountIndex);
  rememberDerivedNpub(address, keys.npub);
  return keys;
}
