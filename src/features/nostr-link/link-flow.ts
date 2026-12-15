/**
 * The AE↔Nostr link protocol, as a pure (React-free) orchestration so it can be
 * unit- and integration-tested without a wallet UI. The React surface
 * (`useNostrLinkCheck`) is a thin wrapper over these functions.
 *
 * Bindings, per the Stage 2 brief:
 *  - claim / submit go through the generated `NostrLinkService` (never a
 *    hand-rolled fetch client);
 *  - the AE signature goes through the wallet's address-link channel
 *    (`signAndVerifyAddressLink` → `signAddressLink`), which builds the signed
 *    text itself and works for the inline, extension and WalletConnect wallets;
 *  - the kind-22242 proof is signed through the `NostrIdentityProvider` seam
 *    (`createNostrProofEvent`), never a raw nostr secret key.
 */
import { AccountsService, NostrLinkService } from '@/api/generated';
import { ApiError } from '@/api/generated/core/ApiError';
import { OpenAPI } from '@/api/generated/core/OpenAPI';
import { type AddressLinkIntent, buildAddressLinkMessage } from '@/utils/addressLinkMessage';
import { type SignAddressLinkFn, signAndVerifyAddressLink } from '@/utils/signLinkMessage';
import type { NostrIdentityProvider } from '@/features/chat/identity/nostr-identity';
import { clearNostrSubmission, readNostrSubmission, rememberNostrSubmission } from './storage';
import { createNostrProofEvent } from './nostr-proof';

/** The `/api/address-links/nostr/claim` response, as far as it is read. */
export interface NostrClaimResult {
  nonce: number;
}

export interface LinkNostrParams {
  /** The æternity account (`ak_…`) doing the linking. */
  address: string;
  /** The bech32 npub being linked to `address`. */
  npub: string;
  /** Nostr signing seam for the kind-22242 proof. */
  identity: NostrIdentityProvider;
  /** Wallet address-link channel for the AE signature. */
  signAddressLink: SignAddressLinkFn;
}

// The backend returns a txHash only once the link tx is mined and succeeded, so
// a receipt stands in for the link through a prolonged indexer lag rather than
// starting another registration. Past a day the API is trusted again: a link it
// still lacks was lost or undone, and registering again is the way out.
const SUBMISSION_BRIDGE_MS = 24 * 60 * 60_000;

function submittedLink(api: string, address: string): string | null {
  const submitted = readNostrSubmission(api, address);
  if (!submitted) return null;
  if (Date.now() - submitted.submittedAt >= SUBMISSION_BRIDGE_MS) {
    clearNostrSubmission(api, address);
    return null;
  }
  return submitted.npub;
}

/**
 * Check the backend first. A recently accepted submission bridges stale/missing
 * account records while the indexer catches up, including after a page reload.
 * Transport/server failures are unknown, never evidence of a missing link.
 */
export async function fetchNostrLink(address: string): Promise<string | null> {
  const api = OpenAPI.BASE;
  try {
    const account = (await AccountsService.getAccount({ address })) as {
      links?: Record<string, string> | null;
    } | null;
    if (!account || typeof account !== 'object') throw new Error('Invalid account response');
    const linked = account.links?.nostr;
    if (linked) {
      clearNostrSubmission(api, address);
      return linked;
    }
  } catch (error) {
    const submitted = submittedLink(api, address);
    if (submitted) return submitted;
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  return submittedLink(api, address);
}

/**
 * Run the full claim → AE-sign → nostr-proof → submit round-trip. Resolves when
 * the backend has accepted and relayed the on-chain link; throws on any failure,
 * with the backend's message when it refused.
 */
export async function linkNostrIdentity({
  address,
  npub,
  identity,
  signAddressLink,
}: LinkNostrParams): Promise<{ txHash?: string }> {
  const api = OpenAPI.BASE;
  // 1. Claim — get the on-chain nonce.
  const claim = (await NostrLinkService.nostrLinkControllerClaim({
    requestBody: { address, value: npub },
  })) as NostrClaimResult;
  const intent: AddressLinkIntent = {
    action: 'link', principal: address, provider: 'nostr', value: npub, nonce: claim.nonce,
  };

  // 2. AE signature — over the standard signed-message digest (hashMessage) of
  //    the link message, verified locally against `address` before it leaves the
  //    client. This is the exact digest the contract's `verify_user_sig` checks.
  const signature = await signAndVerifyAddressLink(address, signAddressLink, intent);

  // 3. Nostr proof — kind-22242 event whose content is the same link message,
  //    signed through the identity seam. Built last so `created_at` is freshest.
  const nostrEvent = await createNostrProofEvent(identity, buildAddressLinkMessage(intent));

  // 4. Submit.
  const result = (await NostrLinkService.nostrLinkControllerSubmit({
    requestBody: {
      address,
      value: npub,
      nonce: claim.nonce,
      signature,
      nostr_event: nostrEvent,
    },
  })) as { txHash?: string };
  if (result.txHash) rememberNostrSubmission(api, address, npub, result.txHash);
  return result;
}
