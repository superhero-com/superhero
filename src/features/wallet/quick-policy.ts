import {
  AbiVersion, type Encoded, Encoding, Tag, encode, isAddressValid, rebuildUnpackedTx, unpackTx,
} from '@aeternity/aepp-sdk';
import { AciContractCallEncoder } from '@aeternity/aepp-calldata';
import TIPPING from 'tipping-contract/generated/Tipping_v3.aci.json';
import LIKES from '../social/utils/TimelineLikes.aci.json';

/** Captured before signing. Amounts are integer aettos, media excludes the reply marker. */
export type QuickIntent =
  | { kind: 'like' | 'unlike'; postId: string }
  | { kind: 'post'; content: string; media: readonly string[] }
  | { kind: 'reply'; postId: string; content: string; media: readonly string[] }
  | { kind: 'send'; recipient: string; amount: string }
  | { kind: 'tip'; recipient: string; amount: string; payload: string };

// Independent trust anchors. Runtime CONFIG overrides must never expand the worker's authority.
const LIKES_MAINNET = 'ct_SvvMLP9zU9bCcwjWAG1JnwnzePDbC33fba21hVAQfv5yzy8QF';
const POSTS = {
  ae_mainnet: 'ct_2Hyt9ZxzXra5NAzhePkRsDPDWppoatVD7CtHnUoHVbuehwR8Nb',
  ae_uat: 'ct_2J1wuuw9urs9ADBh5QbvuPyUCLdKbW5YRkfhgPoN7rGjBbPiBW',
};
const likes = new AciContractCallEncoder(LIKES);
const posts = new AciContractCallEncoder(TIPPING);
const validPostId = (id: string) => typeof id === 'string'
  && id.length <= 128 && /^[A-Za-z0-9]+_v[1-9][0-9]*$/.test(id);

function validTip(payload: string, networkId: string) {
  if (payload === 'TIP_PROFILE') return true;
  if (typeof payload !== 'string') return false;
  if (payload.startsWith('TIP_POST:')) return validPostId(payload.slice('TIP_POST:'.length));
  const parts = payload.split(':');
  return parts.length === 4 && parts[0] === 'TIP_SHORT' && parts[1] === networkId
    && isAddressValid(parts[2], Encoding.ContractAddress) && /^[a-zA-Z0-9-]{1,80}$/.test(parts[3]);
}

/**
 * Maximum AE debit, in aettos, for this exact action. Null always means manual review.
 * No state, RPC, browser configuration or key access. The session enforces its limits separately.
 */
export function quickCost(
  tx: Encoded.Transaction,
  intent: QuickIntent,
  address: string,
  networkId: string,
): bigint | null {
  try {
    if (networkId !== 'ae_mainnet' && networkId !== 'ae_uat') return null;
    const decoded = unpackTx(tx);
    if (decoded.tag !== Tag.SpendTx && decoded.tag !== Tag.ContractCallTx) return null;
    // Reject noncanonical or lossy decodes. Only the original bytes may ever be signed.
    if (decoded.version !== 1 || !Number.isSafeInteger(decoded.nonce) || decoded.nonce < 1
      || !Number.isSafeInteger(decoded.ttl) || decoded.ttl < 0 || rebuildUnpackedTx(decoded) !== tx
      || BigInt(decoded.fee) <= 0n) return null;

    if (decoded.tag === Tag.SpendTx) {
      if (intent.kind !== 'send' && intent.kind !== 'tip') return null;
      if (decoded.senderId !== address || decoded.recipientId !== intent.recipient
        || !isAddressValid(intent.recipient, Encoding.AccountAddress)
        || decoded.amount !== intent.amount || BigInt(decoded.amount) <= 0n) return null;
      if (intent.kind === 'tip' && !validTip(intent.payload, networkId)) return null;
      const memo = intent.kind === 'tip' ? intent.payload : '';
      const payload = encode(new TextEncoder().encode(memo), Encoding.Bytearray);
      if (decoded.payload !== payload) return null;
      return BigInt(decoded.amount) + BigInt(decoded.fee);
    }

    if (decoded.callerId !== address || decoded.abiVersion !== AbiVersion.Fate
      || decoded.amount !== '0' || !Number.isSafeInteger(decoded.gasLimit)
      || decoded.gasLimit <= 0 || BigInt(decoded.gasPrice) <= 0n) return null;
    if (intent.kind === 'like' || intent.kind === 'unlike') {
      if (networkId !== 'ae_mainnet' || decoded.contractId !== LIKES_MAINNET || decoded.ttl < 1
        || !validPostId(intent.postId)
        || decoded.callData !== likes.encodeCall('TimelineLikes', intent.kind, [intent.postId])) return null;
    } else if (intent.kind === 'post' || intent.kind === 'reply') {
      if (decoded.contractId !== POSTS[networkId] || typeof intent.content !== 'string'
        || !Array.isArray(intent.media) || intent.media.length > 4
        || (!intent.content.trim() && !intent.media.length)
        || !intent.media.every((ref) => typeof ref === 'string'
          && /^ipfs:superhero:images:bafy[a-z2-7]{55}$/.test(ref))) return null;
      if (intent.kind === 'reply' && !validPostId(intent.postId)) return null;
      const media = intent.kind === 'reply' ? [`comment:${intent.postId}`, ...intent.media] : intent.media;
      if (decoded.callData !== posts.encodeCall('Tipping', 'post_without_tip', [intent.content, media])) return null;
    } else return null;
    return BigInt(decoded.fee) + BigInt(decoded.gasLimit) * BigInt(decoded.gasPrice);
  } catch {
    return null;
  }
}
