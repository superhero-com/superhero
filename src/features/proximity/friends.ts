import { schnorr } from '@noble/curves/secp256k1.js';
import { decode } from 'nostr-tools/nip19';

import type { Friend } from './engine';
import type { RevocationCheck } from './revocations';

export interface IMutualFollow {
  address: string;
  publicName: string | null;
  /** The Nostr key the API reports for the account (hex or npub), unverified. */
  nostrPubkey: string | null;
}

export interface MutualFollowsPage {
  items: IMutualFollow[];
  /** Pass back as `cursor` for the next page; `null` ends the list. */
  nextCursor: string | null;
}

export interface ISocialGraphRelationship {
  viewerFollowsTarget: boolean;
  targetFollowsViewer: boolean;
  viewerBlockedTarget: boolean;
  targetBlockedViewer: boolean;
}

/** The contract reads that decide who is a friend: the source of truth the API indexes. */
export interface ChainReader {
  /** Follows and blocks between `viewer` and `target`, as the contract holds them now. */
  relationship(viewer: string, target: string): Promise<ISocialGraphRelationship>;
  /**
   * The Nostr identity `address` linked on the address-links contract, as
   * stored; null without one.
   */
  nostrLink(address: string): Promise<string | null>;
  /**
   * Whether the social graph moved on: a successor named, frozen, or importing.
   * Follows then land on another contract, so this one no longer says who is a friend.
   */
  retired(): Promise<boolean>;
}

export interface VerifiedFriend extends Friend {
  name: string | null;
  /** Milliseconds: when both follows and the key were last confirmed on-chain. */
  verifiedAt: number;
}

/** The social contract caps follows at 10,000 per account, 100 per page. */
const MUTUAL_MAX_PAGES = 100;
const REVERIFY_AFTER_MS = 24 * 3600 * 1000;
/**
 * A confirmation older than this no longer counts, not even while the chain
 * can't be reached: an unfollow or block must take effect within it.
 */
export const FRIEND_TRUST_MS = 2 * REVERIFY_AFTER_MS;
/** A friend whose key the API reports differently is re-checked this often, not on every sync. */
const KEY_CHANGE_RECHECK_MS = 10 * 60 * 1000;
const CHAIN_CONCURRENCY = 4;

const HEX_KEY = /^[0-9a-f]{64}$/;

/** Whether we may still send this friend our area: confirmed on-chain recently enough. */
export function isTrusted(friend: VerifiedFriend, nowMs: number): boolean {
  return friend.verifiedAt > 0 && nowMs - friend.verifiedAt < FRIEND_TRUST_MS;
}

/** A Nostr public key as lowercase hex, from hex or npub; null for anything else. */
export function normalizePubkey(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (HEX_KEY.test(trimmed.toLowerCase())) return trimmed.toLowerCase();
  try {
    const decoded = decode(trimmed);
    return decoded.type === 'npub' ? decoded.data : null;
  } catch {
    return null;
  }
}

/**
 * Whether a key we would encrypt to is a point on the curve. NIP-44 throws on
 * one that isn't, and a single such key would fail every wrap of a batch,
 * the 'off' cards included. Checked only on the key we pin: it costs a square root.
 */
function isOnCurve(hex: string): boolean {
  try {
    schnorr.utils.lift_x(BigInt(`0x${hex}`));
    return true;
  } catch {
    return false;
  }
}

/** Every mutual follow the API lists, page by page. */
export async function fetchMutual(
  page: (cursor?: string) => Promise<MutualFollowsPage>,
): Promise<IMutualFollow[]> {
  const items: IMutualFollow[] = [];
  let cursor: string | undefined;
  for (let index = 0; index < MUTUAL_MAX_PAGES; index += 1) {
    const result = await page(cursor);
    items.push(...result.items);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return items;
}

async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Keeps the API's mutual follows that the chain confirms: both follow, neither
 * blocked, and the key comes from the address-links contract, not the API, so
 * an API that lies can never add a key. Confirmations are cached for a day;
 * while the chain can't be reached, one up to {@link FRIEND_TRUST_MS} old still
 * counts. A friend the API stops listing stays while the chain still confirms
 * them, so one bad API answer doesn't cost them their card and episode. Once
 * the contract is retired nobody is a friend: an unfollow or block would land
 * on its successor, which this one never hears of.
 */
export async function verifyFriends(
  me: { address: string; pubkey: string },
  items: readonly IMutualFollow[],
  chain: ChainReader,
  previous: Readonly<Record<string, VerifiedFriend>>,
  nowMs: number,
  revocations?: RevocationCheck,
): Promise<VerifiedFriend[]> {
  const retired = chain.retired().catch(() => false);
  const revoked = new Error('friend no longer verified');
  const confirm = async (address: string, name: string | null, pinned?: VerifiedFriend) => {
    try {
      // A definitive revocation wins even if the other contract is unreachable.
      const [mutual, pubkey] = await Promise.all([
        chain.relationship(me.address, address).then(
          (relation) => {
            if (
              !relation.viewerFollowsTarget
              || !relation.targetFollowsViewer
              || relation.viewerBlockedTarget
              || relation.targetBlockedViewer
            ) {
              throw revoked;
            }
            return true;
          },
          () => false,
        ),
        chain.nostrLink(address).then(
          (link) => {
            const key = normalizePubkey(link);
            if (!key || !isOnCurve(key)) throw revoked;
            return key;
          },
          () => undefined,
        ),
      ]);
      if (mutual && pubkey) {
        return {
          address, pubkey, name, verifiedAt: nowMs,
        };
      }
      return pinned && (!pubkey || pubkey === pinned.pubkey) && isTrusted(pinned, nowMs)
        ? { ...pinned, name }
        : null;
    } catch (error) {
      if (error !== revoked) throw error;
      return null;
    }
  };

  const waiting = revocations?.waiting ?? new Set<string>();
  const removed = await mapLimited([...waiting], CHAIN_CONCURRENCY, async (address) => {
    try {
      const relation = await chain.relationship(me.address, address);
      return !relation.viewerFollowsTarget || relation.viewerBlockedTarget ? address : null;
    } catch {
      return null;
    }
  });
  const listed = await mapLimited(items, CHAIN_CONCURRENCY, async (item) => {
    const hint = normalizePubkey(item.nostrPubkey);
    if (!hint || item.address === me.address || waiting.has(item.address)) return null;
    const pinned = revocations?.has(item.address) ? undefined : previous[item.address];
    if (pinned) {
      const age = nowMs - pinned.verifiedAt;
      if (age < REVERIFY_AFTER_MS && (hint === pinned.pubkey || age < KEY_CHANGE_RECHECK_MS)) {
        return { ...pinned, name: item.publicName };
      }
    }
    return confirm(item.address, item.publicName, pinned);
  });

  const onList = new Set(items.map((item) => item.address));
  const unlisted = Object.values(previous).filter(
    (friend) => !onList.has(friend.address)
      && friend.address !== me.address
      && !revocations?.has(friend.address),
  );
  // The API says they're gone; without the chain to say otherwise, they are.
  const kept = await mapLimited(
    unlisted,
    CHAIN_CONCURRENCY,
    (friend) => confirm(friend.address, friend.name).catch(() => null),
  );
  if (await retired) return [];
  const found = [...listed, ...kept].filter(
    (friend): friend is VerifiedFriend => friend !== null,
  );
  // The contract keeps each link unique only as spelled, so hex and npub can name one key twice:
  // a card to it would reach whoever holds it, whichever address they are.
  const holders = new Map<string, number>();
  for (const { pubkey } of found) holders.set(pubkey, (holders.get(pubkey) ?? 0) + 1);
  const verified = found.filter(
    ({ pubkey }) => pubkey !== me.pubkey && holders.get(pubkey) === 1,
  );
  return revocations
    ? revocations.reconcile(
      removed.filter((address) => address !== null),
      verified,
      previous,
    )
    : verified;
}
