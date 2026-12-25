// @vitest-environment node
import {
  beforeEach, describe, expect, it,
} from 'vitest';
import { failNextRead, installIndexedDb } from '@/__tests__/helpers/browserStorage';
import type { NostrEvent } from '../core/types';
import { ContactService } from '../domains/contacts/contacts.service';
import {
  clearUnreadCount, getChatManifest, incrementUnreadCount, loadUnreadCounts, saveChatManifest,
} from '../domains/conversations/conversations.storage';
import { DirectMessageService } from '../domains/direct-messages/dm.service';
import {
  deleteMessage, getReadReceipts, loadMessages, markAsRead, updateMessage,
} from '../domains/direct-messages/dm.storage';
import type { NostrIdentityProvider } from '../identity/nostr-identity';
import type { NostrClient } from '../nostr/nostr-client';
import { setChatStore } from '../storage/chat-store';
import { createEncryptedKeyValueStore } from '../storage/encrypted-kv-store';
import { createIndexedDbKeyValueStore } from '../storage/kv-store';
import { deriveMessageStorageKey } from '../storage/message-storage-key';

const ME = 'e'.repeat(64);
const PEER = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

const event = (id: string, from: string, to = ME): NostrEvent => ({
  id, kind: 4, pubkey: from, tags: [['p', to]], content: '', created_at: 1, sig: '',
});

/** The service of one signed-in user, whose relay publishes the way the test says. */
function dmService(publishEvent: (service: DirectMessageService) => Promise<string>) {
  const identity = {
    getPublicKey: async () => ME,
    nip04Encrypt: async (_to: string, text: string) => text,
  } as NostrIdentityProvider;
  const client = {} as NostrClient;
  const service = new DirectMessageService(client, identity);
  client.publishEvent = () => publishEvent(service);
  return service;
}
const receive = (id: string, text: string) => (
  dmService(async () => 'unused').processIncomingDM(event(id, PEER), text, PEER)
);
const saved = async (peer = PEER) => (await loadMessages(peer)).map(({ content }) => content);

beforeEach(() => {
  installIndexedDb();
  setChatStore(createIndexedDbKeyValueStore());
});

describe('direct messages kept on the device', () => {
  it('keeps a message that arrives while another is being sent', async () => {
    const service = dmService(async () => 'sent-1');

    await Promise.all([
      service.sendMessage(PEER, 'mine'),
      service.processIncomingDM(event('theirs-1', PEER), 'theirs', PEER),
    ]);

    expect((await saved()).sort()).toEqual(['mine', 'theirs']);
  });

  it('keeps a sent message once when the relay echoes it before confirming it', async () => {
    const service = dmService(async (self) => {
      await self.processIncomingDM(event('sent-1', ME, PEER), 'hi', PEER);
      return 'sent-1';
    });

    await service.sendMessage(PEER, 'hi');

    expect(await saved()).toEqual(['hi']);
  });

  it('keeps a received message once, however often relays deliver it', async () => {
    await Promise.all([receive('theirs-1', 'hi'), receive('theirs-1', 'hi')]);
    await receive('theirs-1', 'hi');

    expect(await saved()).toEqual(['hi']);
  });

  it('keeps two equal messages, which are not the same message', async () => {
    let sent = 0;
    const service = dmService(async () => { sent += 1; return `sent-${sent}`; });

    await service.sendMessage(PEER, 'hi');
    await service.sendMessage(PEER, 'hi');

    expect(await saved()).toEqual(['hi', 'hi']);
  });

  it('keeps every message no relay took, marked as failed, and says so', async () => {
    const service = dmService(async () => { throw new Error('relay down'); });

    await expect(service.sendMessage(PEER, 'hi')).rejects.toThrow('relay down');
    await expect(service.sendMessage(PEER, 'anyone?')).rejects.toThrow('relay down');

    const status = { type: 'failed', reason: 'relay down' };
    expect(await loadMessages(PEER)).toEqual([
      expect.objectContaining({ content: 'hi', status }),
      expect.objectContaining({ content: 'anyone?', status }),
    ]);
  });

  it('keeps every change to a conversation made at the same time', async () => {
    await receive('1', 'typo');
    await receive('2', 'to delete');

    await Promise.all([
      updateMessage(PEER, 'msg_1', { content: 'fixed' }),
      deleteMessage(PEER, 'msg_2'),
      receive('3', 'new'),
      markAsRead(PEER, 'msg_1'),
      markAsRead(PEER, 'msg_3'),
    ]);

    expect(await saved()).toEqual(['fixed', 'new']);
    expect(Object.keys(await getReadReceipts(PEER))).toEqual(['msg_1', 'msg_3']);
  });

  it('remembers every conversation when two start at once', async () => {
    const service = dmService(async () => 'unused');
    const contacts = new ContactService();

    await Promise.all([PEER, OTHER].flatMap((peer) => [
      service.processIncomingDM(event(`from-${peer}`, peer), 'hi', peer),
      contacts.ensureContact(peer),
    ]));

    expect(Object.keys(await getChatManifest()).sort()).toEqual([`dm_${PEER}`, `dm_${OTHER}`]);
    const people = await contacts.getAllContacts();
    expect(people.map(({ pubkey }) => pubkey).sort()).toEqual([PEER, OTHER]);
  });

  it('does not bring back an unread badge cleared while another chat gets a message', async () => {
    await incrementUnreadCount('dm_read');

    await Promise.all([incrementUnreadCount('dm_other'), clearUnreadCount('dm_read')]);

    expect(await loadUnreadCounts()).toEqual({ dm_read: 0, dm_other: 1 });
  });
});

describe('chats the browser fails to read once', () => {
  it('keeps the conversation a new message belongs to', async () => {
    await receive('theirs-1', 'first');
    failNextRead();

    await expect(receive('theirs-2', 'second')).rejects.toThrow('Could not read.');
    await receive('theirs-3', 'third');

    expect(await saved()).toEqual(['first', 'third']);
  });

  it('keeps the unread badges of the other chats', async () => {
    await incrementUnreadCount('dm_other');
    failNextRead();

    await expect(incrementUnreadCount('dm_new')).rejects.toThrow('Could not read.');

    expect(await loadUnreadCounts()).toEqual({ dm_other: 1 });
  });

  it('keeps the name given to a contact', async () => {
    const contacts = new ContactService();
    await contacts.addContact(PEER, 'My friend');
    failNextRead();

    await expect(contacts.ensureContact(PEER)).rejects.toThrow('Could not read.');

    expect(await contacts.ensureContact(PEER)).toMatchObject({ nickname: 'My friend' });
  });

  it('does not call a message failed that the relay took, or it would be sent twice', async () => {
    const service = dmService(async () => 'sent-1');
    failNextRead();

    expect(await service.sendMessage(PEER, 'hi')).toMatchObject({ status: { type: 'sent' } });
    expect(await saved()).toEqual([]);

    await service.processIncomingDM(event('sent-1', ME, PEER), 'hi', PEER);
    expect(await saved()).toEqual(['hi']);
  });
});

it('lists a chat again when the list on the device is one only another account can read', async () => {
  const device = createIndexedDbKeyValueStore();
  const openAs = async (privateKey: string) => setChatStore(
    createEncryptedKeyValueStore(device, await deriveMessageStorageKey(privateKey)),
  );
  await openAs('bb'.repeat(32));
  await receive('theirs-1', 'hi');
  await openAs('aa'.repeat(32));
  await saveChatManifest({ dm_theirs: { type: 'dm', lastActivity: 1 } });

  await openAs('bb'.repeat(32));
  expect(await getChatManifest()).toEqual({});
  await receive('theirs-1', 'hi');

  expect(Object.keys(await getChatManifest())).toEqual([`dm_${PEER}`]);
});
