import { randomBytes } from '@noble/hashes/utils.js';
import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  type NostrEvent,
  validateEvent,
  verifyEvent,
} from 'nostr-tools/pure';

import type { NostrIdentityProvider } from '@/features/chat/identity/nostr-identity';
import { NostrIdentityLockedError } from '@/features/chat/identity/revocable-identity';

import { NearbyKind, WRAP_LIFETIME_SEC, WRAP_TIME_JITTER_SEC } from './constants';
import type { Rumor } from './payloads';

/**
 * The account key, behind the chat identity seam. The mobile app passes the raw
 * secret here; on the web it never leaves the session.
 */
export type NearbyIdentity = Pick<
NostrIdentityProvider,
'getPublicKey' | 'signEvent' | 'nip44Encrypt' | 'nip44Decrypt'
>;

/**
 * Fixed values replace the random ones only in tests and vectors. The seal's
 * nonce is the identity's to pick, so only its time can be fixed here.
 */
export interface SealOptions {
  createdAt?: number;
}

export interface WrapOptions {
  seal?: SealOptions;
  createdAt?: number;
  nonce?: Uint8Array;
  ephemeralKey?: Uint8Array;
}

export type UnwrapFailure = 'not-for-me' | 'bad-wrap' | 'bad-seal' | 'bad-rumor' | 'impersonation';

export type Unwrapped =
  { ok: true; sender: string; rumor: Rumor } | { ok: false; reason: UnwrapFailure };

/** NIP-59 backdating, so the relay can't line wraps up with the moment they were sent. */
function jittered(nowSec: number): number {
  const random = new DataView(randomBytes(4).buffer).getUint32(0);
  return nowSec - (random % (WRAP_TIME_JITTER_SEC + 1));
}

export async function seal(
  rumor: Rumor,
  identity: NearbyIdentity,
  recipient: string,
  nowSec: number,
  options: SealOptions = {},
): Promise<NostrEvent> {
  return identity.signEvent({
    kind: NearbyKind.Seal,
    created_at: options.createdAt ?? jittered(nowSec),
    tags: [],
    content: await identity.nip44Encrypt(recipient, JSON.stringify(rumor)),
  });
}

/**
 * Wraps a signed seal for `recipient` under a one-time key. It expires
 * {@link WRAP_LIFETIME_SEC} after its backdated `created_at` unless an
 * `expiration` is given, so the tag tells no more about when it was sent.
 */
export function wrapSeal(
  sealed: NostrEvent,
  recipient: string,
  expiration: number | undefined,
  nowSec: number,
  options: Omit<WrapOptions, 'seal'> = {},
): NostrEvent {
  const ephemeral = options.ephemeralKey ?? generateSecretKey();
  const createdAt = options.createdAt ?? jittered(nowSec);
  return finalizeEvent(
    {
      kind: NearbyKind.GiftWrap,
      created_at: createdAt,
      tags: [
        ['p', recipient],
        ['expiration', String(expiration ?? createdAt + WRAP_LIFETIME_SEC)],
      ],
      content: encrypt(
        JSON.stringify(sealed),
        getConversationKey(ephemeral, recipient),
        options.nonce,
      ),
    },
    ephemeral,
  );
}

export async function giftWrap(
  rumor: Rumor,
  identity: NearbyIdentity,
  recipient: string,
  expiration: number | undefined,
  nowSec: number,
  options: WrapOptions = {},
): Promise<NostrEvent> {
  const sealed = await seal(rumor, identity, recipient, nowSec, options.seal);
  return wrapSeal(sealed, recipient, expiration, nowSec, options);
}

async function decryptJson(
  identity: NearbyIdentity,
  peer: string,
  payload: string,
): Promise<unknown> {
  let text: string;
  try {
    text = await identity.nip44Decrypt(peer, payload);
  } catch (error) {
    // A locked session says nothing about the wrap: it has to stay unopened, not turn bad.
    if (error instanceof NostrIdentityLockedError) throw error;
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isSigned = (value: unknown): value is NostrEvent => (
  validateEvent(value) && verifyEvent(value as NostrEvent)
);

/**
 * Opens a gift wrap addressed to `identity`, whose public key is `me`. The
 * sender is the seal's signer, and the rumor must name that same key:
 * otherwise anyone could seal a rumor that claims to come from a friend.
 */
export async function unwrap(
  wrap: NostrEvent,
  identity: NearbyIdentity,
  me?: string,
): Promise<Unwrapped> {
  const self = me ?? await identity.getPublicKey();
  const recipients = Array.isArray(wrap?.tags) ? wrap.tags.filter((tag) => tag[0] === 'p') : [];
  if (recipients.length !== 1 || recipients[0][1] !== self) {
    return { ok: false, reason: 'not-for-me' };
  }
  if (wrap.kind !== NearbyKind.GiftWrap || !isSigned(wrap)) {
    return { ok: false, reason: 'bad-wrap' };
  }

  const sealed = await decryptJson(identity, wrap.pubkey, wrap.content);
  if (!isSigned(sealed) || sealed.kind !== NearbyKind.Seal) {
    return { ok: false, reason: 'bad-seal' };
  }

  const rumor = await decryptJson(identity, sealed.pubkey, sealed.content);
  if (
    !validateEvent(rumor)
    || typeof (rumor as Rumor).id !== 'string'
    || getEventHash(rumor) !== (rumor as Rumor).id
  ) {
    return { ok: false, reason: 'bad-rumor' };
  }
  if (rumor.pubkey !== sealed.pubkey) return { ok: false, reason: 'impersonation' };
  return { ok: true, sender: sealed.pubkey, rumor: rumor as Rumor };
}
