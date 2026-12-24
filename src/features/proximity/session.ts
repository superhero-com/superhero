import { CONFIG } from '@/config';
import { createRevocableNostrIdentity } from '@/features/chat/identity/revocable-identity';
import { roomKeySession } from '@/features/chat/session/room-session';

import { nearbyChainReader } from './chain-reader';
import { nearbyRelayUrl } from './config';
import { fetchMutual, verifyFriends } from './friends';
import type { NearbyIdentity } from './protocol';
import { NearbyRelay } from './relay';
import { friendRevocations } from './revocations';
import { type NearbyDeps, NearbyService } from './service';
import { listMutualFollows } from './social-graph';
import { holdsKey, nearbyChatStore } from './store';

/**
 * The chat session's key, for `pubkey` only. Unlike chat's own identity it
 * never counts as chat activity: syncs run unattended, and must not keep the
 * key unlocked past the idle timeout.
 */
export function nearbyIdentity(pubkey: string): NearbyIdentity {
  return createRevocableNostrIdentity(() => (holdsKey(pubkey) ? roomKeySession.identity() : null));
}

export interface NearbyAccount {
  /** The account's aeternity address. */
  address: string;
  /** The Nostr key the account links to, the one chat unlocks. */
  pubkey: string;
  notify: NearbyDeps['notify'];
  /** How finely the location permission lets us share; without it, nothing limits it. */
  permission?: NearbyDeps['permission'];
}

/**
 * The service for one account: its inbox on the nearby relay, its state in the
 * chat store, and friends from the API that the pinned contracts confirm.
 * It stops once chat no longer holds the account's key.
 */
export function createNearbyService({
  address, pubkey, notify, permission,
}: NearbyAccount): NearbyService {
  const url = nearbyRelayUrl();
  const social = CONFIG.SOCIAL_GRAPH_CONTRACT_ADDRESS;
  if (!url || !social) throw new Error(`Friends nearby is not configured for ${CONFIG.NETWORK}`);
  const chain = nearbyChainReader();
  const keys = { identity: nearbyIdentity(pubkey), pubkey };
  const revocations = friendRevocations(CONFIG.NETWORK, address);
  const isCurrent = () => holdsKey(pubkey);
  return new NearbyService({
    keys,
    revocations,
    permission,
    isCurrent,
    inbox: new NearbyRelay(url, keys),
    store: nearbyChatStore(pubkey),
    async loadFriends(previous, nowMs) {
      await revocations.load();
      const check = revocations.check(isCurrent);
      const mutual = await fetchMutual((cursor) => listMutualFollows(address, cursor));
      return verifyFriends({ address, pubkey }, mutual, chain, previous, nowMs, check);
    },
    notify,
  });
}
