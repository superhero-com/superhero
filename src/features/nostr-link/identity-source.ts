/**
 * The chat identity the link flow signs with. `resolveChatKey` finds and unlocks the key; it is
 * read here only for its public `npub` and handed to the provider, which keeps it private.
 */
import { resolveChatKey } from '@/features/chat/identity/chat-key';
import { createDerivedNostrIdentity } from '@/features/chat/identity/derived-identity';
import type { NostrIdentityProvider } from '@/features/chat/identity/nostr-identity';

export interface LinkNostrIdentity {
  npub: string;
  identity: NostrIdentityProvider;
}

/** Resolver the link flow calls when the user chooses to link. */
export type DeriveLinkIdentity = (address: string) => Promise<LinkNostrIdentity>;

export const deriveLinkIdentity: DeriveLinkIdentity = async (address) => {
  const keys = await resolveChatKey(address, { context: { kind: 'nostr-link' } });
  return { npub: keys.npub, identity: createDerivedNostrIdentity(keys) };
};
