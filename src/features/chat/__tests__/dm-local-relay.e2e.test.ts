// @vitest-environment node
import {
  describe, expect, it, beforeEach, afterEach,
} from 'vitest';
import { startNostrRelay } from '../../../../e2e/helpers/nostr-relay';
import { encryptMessage, generateKeys } from '../nostr/crypto';
import { NostrKeySession } from '../identity/nostr-session';
import { createRevocableNostrIdentity } from '../identity/revocable-identity';
import { NostrClient } from '../nostr/nostr-client';
import { NostrEventHandler } from '../nostr/event-handler';
import { incomingDMsFilter, ownEventsFilter } from '../nostr/dm-filters';
import { DirectMessageService } from '../domains/direct-messages/dm.service';
import { setChatStore, clearChatStore } from '../storage/chat-store';
import { createInMemoryKeyValueStore } from '../storage/kv-store';

// Opt-in because this suite opens real loopback WebSocket listeners.
describe.skipIf(!process.env.DM_LOCAL_E2E)('two-account authenticated DM delivery', () => {
  let relay: Awaited<ReturnType<typeof startNostrRelay>>;
  const clients: NostrClient[] = [];
  const sessions: NostrKeySession[] = [];

  function account() {
    const keys = generateKeys();
    const session = new NostrKeySession();
    session.unlock(keys);
    sessions.push(session);
    const identity = createRevocableNostrIdentity(() => session.identity());
    const client = new NostrClient(identity, { [relay.url]: { read: true, write: true } });
    clients.push(client);
    const received: string[] = [];
    const handler = new NostrEventHandler(identity, {
      onDirectMessage: (event, text) => {
        if (event.pubkey !== keys.publicKey) received.push(text);
      },
      onProfile: () => {},
      onReaction: () => {},
      onEventDeleted: () => {},
    });
    client.on('event', (event) => handler.queueEvent(event));
    client.subscribe([ownEventsFilter(keys.publicKey), incomingDMsFilter(keys.publicKey)]);
    return {
      keys, client, identity, received, service: new DirectMessageService(client, identity),
    };
  }

  beforeEach(async () => {
    relay = await startNostrRelay();
    setChatStore(createInMemoryKeyValueStore());
  });
  afterEach(async () => {
    clients.splice(0).forEach((client) => client.destroy());
    sessions.splice(0).forEach((session) => session.lock('explicit'));
    clearChatStore();
    await relay?.close();
  });

  it('sends valid filters, authenticates reads, and delivers encrypted messages both ways', async () => {
    const alice = account();
    const bob = account();
    await expect.poll(() => relay.authCount).toBe(2);
    expect(relay.invalidRequests).toEqual([]);
    await alice.service.sendMessage(bob.keys.publicKey, 'hello bob');
    await expect.poll(() => bob.received).toEqual(['hello bob']);
    await bob.service.sendMessage(alice.keys.publicKey, 'hello alice');
    await expect.poll(() => alice.received).toEqual(['hello alice']);
    expect([...relay.events.values()].every((event) => !event.content.includes('hello'))).toBe(true);
  });

  it('rejects a DM publish when the session locks before relay AUTH', async () => {
    const keys = generateKeys();
    const recipient = generateKeys().publicKey;
    const content = await encryptMessage(keys.privateKey, recipient, 'before lock');
    const session = new NostrKeySession();
    session.unlock(keys);
    sessions.push(session);
    const identity = createRevocableNostrIdentity(() => session.identity(), {
      onActivity: () => session.lock('idle'),
    });
    // A live subscription would authenticate the connection before the publish.
    const client = new NostrClient(identity, { [relay.url]: { read: true, write: true } });
    clients.push(client);

    await expect(client.publishEvent({
      kind: 4,
      tags: [['p', recipient]],
      content,
      created_at: Math.floor(Date.now() / 1000),
    })).rejects.toMatchObject({
      rejections: [{ relay: relay.url, reason: expect.stringContaining('Nostr identity is locked') }],
    });
    expect(relay.authCount).toBe(0);
  });

  it('authenticates a fresh history connection and retrieves offline messages', async () => {
    const alice = account();
    const bob = account();
    await alice.service.sendMessage(bob.keys.publicKey, 'while you were away');
    const fresh = new NostrClient(bob.identity, { [relay.url]: { read: true, write: true } });
    clients.push(fresh);
    const events = await fresh.fetchEvents([incomingDMsFilter(bob.keys.publicKey)]);
    expect(events).toHaveLength(1);
    await expect(bob.identity.nip04Decrypt(alice.keys.publicKey, events[0].content))
      .resolves.toBe('while you were away');
  });

  it('reads back its own sent DMs on a fresh connection', async () => {
    const alice = account();
    const bob = account();
    await alice.service.sendMessage(bob.keys.publicKey, 'sent from another device');
    const fresh = new NostrClient(alice.identity, { [relay.url]: { read: true, write: true } });
    clients.push(fresh);
    const events = await fresh.fetchEvents([ownEventsFilter(alice.keys.publicKey)]);
    expect(events.map((event) => event.kind)).toEqual([4]);
  });

  it.each(['graceful', 'abrupt'] as const)('keeps delivering live DMs after a %s disconnect', async (mode) => {
    const alice = account();
    const bob = account();
    await expect.poll(() => relay.authCount).toBe(2);
    relay.dropConnections(mode);
    await expect.poll(() => relay.authCount, { timeout: 5_000 }).toBe(4);
    await alice.service.sendMessage(bob.keys.publicKey, `after a ${mode} disconnect`);
    await expect.poll(() => bob.received).toEqual([`after a ${mode} disconnect`]);
  });

  it('keeps delivering live DMs after a reconnect when an earlier DM claims a future time', async () => {
    const alice = account();
    const bob = account();
    await expect.poll(() => relay.authCount).toBe(2);
    await alice.client.publishEvent({
      kind: 4,
      tags: [['p', bob.keys.publicKey]],
      content: await alice.identity.nip04Encrypt(bob.keys.publicKey, 'from the future'),
      created_at: Math.floor(Date.now() / 1000) + 3600,
    });
    await expect.poll(() => bob.received).toEqual(['from the future']);
    relay.dropConnections('graceful');
    await expect.poll(() => relay.authCount, { timeout: 5_000 }).toBe(4);
    await alice.service.sendMessage(bob.keys.publicKey, 'after reconnect');
    await expect.poll(() => bob.received).toEqual(['from the future', 'after reconnect']);
  });

  it('keeps delivering live DMs when the socket drops while AUTH waits for an answer', async () => {
    relay.dropOnNextAuth();
    const bob = account();
    await expect.poll(() => relay.authCount, { timeout: 5_000 }).toBe(1);
    const alice = account();
    await alice.service.sendMessage(bob.keys.publicKey, 'after a drop during AUTH');
    await expect.poll(() => bob.received).toEqual(['after a drop during AUTH']);
  });
});
