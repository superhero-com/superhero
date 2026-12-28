/**
 * The rules for giving a wallet its chat key, without any UI. The contract keeps one chat key per
 * wallet and one wallet per chat key, so both are checked before the wallet is asked to sign.
 */
import { AccountsService } from '@/api/generated';
import { createDerivedNostrIdentity } from '@/features/chat/identity/derived-identity';
import type { UserKeys } from '@/features/chat/core/types';
import { hexToNpub } from '@/features/chat/utils/converters';
import type { SignAddressLinkFn } from '@/utils/signLinkMessage';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { fetchNostrLink, linkNostrIdentity } from './link-flow';

export type ChatSetupProblem =
  | 'check-failed' | 'different-key' | 'other-wallet' | 'already-here' | 'no-wallet';

export class ChatSetupError extends Error {
  constructor(readonly problem: ChatSetupProblem, readonly npub?: string) {
    super(`Chat setup stopped: ${problem}`);
  }
}

/** The API may hold a linked key as hex. */
export const toNpub = (value: string): string => (
  /^[0-9a-f]{64}$/i.test(value) ? hexToNpub(value.toLowerCase()) : value
);

/** The wallet this key is linked to, or null. */
async function ownerOf(keys: UserKeys): Promise<string | null> {
  const owners = await AccountsService.resolveByNostr({ pubkeys: keys.publicKey });
  const owner = owners.find(({ nostr_pubkey: key }) => key.toLowerCase() === keys.publicKey);
  return owner?.address ?? null;
}

/**
 * Which wallet an imported key goes with: the one it is linked to, else the active one when that
 * can still take a chat account. A wallet kept in this browser derives its key and never takes one.
 */
export async function walletForKey(active: string | undefined, keys: UserKeys): Promise<string> {
  let owner: string | null;
  let linked: string | null = null;
  try {
    owner = await ownerOf(keys);
    if (!owner && active) linked = await fetchNostrLink(active);
  } catch {
    throw new ChatSetupError('check-failed');
  }
  if (owner) {
    if (indexForAddress(owner) !== null) throw new ChatSetupError('already-here');
    return owner;
  }
  if (!active || indexForAddress(active) !== null || (linked && toNpub(linked) !== keys.npub)) {
    throw new ChatSetupError('no-wallet');
  }
  return active;
}

/**
 * Whether this key is already linked to the wallet. Throws when it cannot be: the wallet has
 * another key, the key has another wallet, or either is unknown.
 */
export async function checkChatKey(address: string, keys: UserKeys): Promise<boolean> {
  let linked: string | null;
  try {
    linked = await fetchNostrLink(address);
  } catch {
    throw new ChatSetupError('check-failed');
  }
  if (linked) {
    const npub = toNpub(linked);
    if (npub !== keys.npub) throw new ChatSetupError('different-key', npub);
    return true;
  }
  let owner: string | null;
  try {
    owner = await ownerOf(keys);
  } catch {
    throw new ChatSetupError('check-failed');
  }
  if (owner && owner !== address) throw new ChatSetupError('other-wallet');
  return false;
}

/** Asks the wallet to sign, and links the key to it. */
export const linkChatKey = (
  address: string,
  keys: UserKeys,
  signAddressLink: SignAddressLinkFn,
) => linkNostrIdentity({
  address, npub: keys.npub, identity: createDerivedNostrIdentity(keys), signAddressLink,
});
