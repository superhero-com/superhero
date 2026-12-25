/**
 * Direct message service — ported from
 * `superhero-app/src/features/chat/domains/direct-messages/dm.service.ts`.
 *
 * Custody: unlike the app service (which held a raw `UserKeys` and called
 * `encryptMessage(keys.privateKey, …)`), the web service signs and encrypts ONLY
 * through a revocable {@link NostrIdentityProvider}. Every path first awaits
 * `identity.getPublicKey()` / `nip04Encrypt`, so once `NostrKeySession.lock()`
 * fires the provider rejects and this service can no longer send or decode — the
 * transport-layer half of the "revocable on lock" precondition. There is a test
 * (`__tests__/revocable-identity.test.ts` companion) asserting a service obtained
 * BEFORE lock rejects AFTER lock.
 */
import type { DirectMessage, NostrEvent } from '../../core/types';
import type { NostrClient } from '../../nostr/nostr-client';
import type { NostrIdentityProvider } from '../../identity/nostr-identity';
import {
  eventToDirectMessage, generateMessageId, createOptimisticStatus, createSentStatus,
} from '../../utils/converters';
import { sanitizeMessageContent, isValidMessageContent } from '../../utils/validators';
import { watchChatStore } from '../../storage/chat-store';
import { appendMessage } from './dm.storage';

export class DirectMessageService {
  private client: NostrClient;

  private identity: NostrIdentityProvider;

  constructor(client: NostrClient, identity: NostrIdentityProvider) {
    this.client = client;
    this.identity = identity;
  }

  /** Encrypt (NIP-04), publish a kind-4 event, and persist the sent message. */
  async sendMessage(toPubkey: string, content: string): Promise<DirectMessage> {
    const sanitized = sanitizeMessageContent(content);
    if (!isValidMessageContent(sanitized)) {
      throw new Error('Message content is empty');
    }

    const isStillOpen = watchChatStore();
    const keep = async (message: DirectMessage) => {
      if (isStillOpen()) await appendMessage(toPubkey, message).catch(() => {});
    };
    // `getPublicKey()` rejects once the session is locked — no stale key path.
    const myPubkey = await this.identity.getPublicKey();
    const optimistic: DirectMessage = {
      type: 'dm',
      id: generateMessageId(),
      content: sanitized,
      fromPubkey: myPubkey,
      toPubkey,
      isFromMe: true,
      timestamp: Date.now(),
      createdAt: Date.now(),
      status: createOptimisticStatus(),
    };

    let eventId: string;
    try {
      const encrypted = await this.identity.nip04Encrypt(toPubkey, sanitized);
      eventId = await this.client.publishEvent({
        kind: 4,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', toPubkey]],
        content: encrypted,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown error';
      await keep({ ...optimistic, status: { type: 'failed', reason } });
      throw error;
    }
    const sent: DirectMessage = { ...optimistic, eventId, status: createSentStatus(eventId) };
    // Not keeping it is no failure to send, which would have the user send it twice. The relay has
    // the message and returns it at the next start.
    await keep(sent);
    return sent;
  }

  /**
   * Persist the domain message for an inbound DM. `isNew` is false for one kept before: relays
   * send the whole history again at every start.
   */
  async processIncomingDM(
    event: NostrEvent,
    decrypted: string,
    otherPubkey: string,
  ): Promise<{ message: DirectMessage; isNew: boolean }> {
    const myPubkey = await this.identity.getPublicKey();
    const message = eventToDirectMessage(event, decrypted, myPubkey);
    const isNew = await appendMessage(otherPubkey, message);
    return { message, isNew };
  }
}
