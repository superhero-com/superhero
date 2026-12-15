import { CONFIG } from '@/config';
import { ensureSecureRelayUrl } from '@/features/chat/nostr/relay-url';

/** The relay this deployment runs friends nearby on; null when it has none, or not over TLS. */
export function nearbyRelayUrl(): string | null {
  const url = CONFIG.NEARBY_RELAY_URL?.trim();
  if (!url) return null;
  try {
    return ensureSecureRelayUrl(url);
  } catch {
    return null;
  }
}

/** A relay, and a social graph contract to check friends on; without both the feature is hidden. */
export function isNearbyConfigured(): boolean {
  return nearbyRelayUrl() !== null && !!CONFIG.SOCIAL_GRAPH_CONTRACT_ADDRESS;
}
