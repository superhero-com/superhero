import {
  afterEach, beforeEach, describe, expect, it,
} from 'vitest';
import { ProfileService } from '../domains/profiles/profiles.service';
import { saveProfile } from '../domains/profiles/profiles.storage';
import type { NostrIdentityProvider } from '../identity/nostr-identity';
import type { NostrClient } from '../nostr/nostr-client';
import { clearChatStore, setChatStore } from '../storage/chat-store';
import { createInMemoryKeyValueStore } from '../storage/kv-store';

/**
 * Publishing replaces the whole public profile, which other Nostr apps read as well. The relay
 * here keeps one profile per person, the last one published.
 */
const ME = 'me';
let relay: Record<string, Record<string, unknown>>;
let requests: number;
let online: boolean;
let unlocked: boolean;
let service: ProfileService;

beforeEach(() => {
  setChatStore(createInMemoryKeyValueStore());
  relay = {};
  requests = 0;
  online = true;
  unlocked = true;
  service = new ProfileService({
    fetchEvents: async ([{ authors }]: { authors: string[] }[]) => {
      requests += 1;
      if (!online) throw new Error('No relay answered');
      return authors.filter((pubkey) => relay[pubkey])
        .map((pubkey) => ({ pubkey, kind: 0, content: JSON.stringify(relay[pubkey]) }));
    },
    publishEvent: async ({ kind, content }: { kind: number; content: string }) => {
      if (kind === 0) relay[ME] = JSON.parse(content);
    },
  } as unknown as NostrClient, {
    getPublicKey: async () => {
      if (!unlocked) throw new Error('Chat is locked');
      return ME;
    },
  } as unknown as NostrIdentityProvider);
});
afterEach(() => clearChatStore());

describe('saving my profile', () => {
  it('keeps what I did not edit, also on a device that has not loaded it yet', async () => {
    relay[ME] = {
      name: 'Old name', lud16: 'me@wallet.example', nip05: 'me@example.com', banner: 'https://example.com/b.png',
    };
    await service.updateMyProfile({ name: 'New name' });

    expect(relay[ME]).toEqual({
      name: 'New name', lud16: 'me@wallet.example', nip05: 'me@example.com', banner: 'https://example.com/b.png',
    });
  });

  it('publishes nothing when the current profile cannot be read', async () => {
    const published = { name: 'Old name', lud16: 'me@wallet.example' };
    relay[ME] = published;
    online = false;

    await expect(service.updateMyProfile({ name: 'New name' })).rejects.toThrow('No relay answered');
    expect(relay[ME]).toBe(published);
  });

  it('builds on my last edit without asking the relays again', async () => {
    await saveProfile(ME, { name: 'Me', about: 'About me' });
    await service.updateMyProfile({ name: 'Still me' });

    expect(relay[ME]).toEqual({ name: 'Still me', about: 'About me' });
    expect(requests).toBe(0);
    expect(await service.getProfile(ME)).toMatchObject({ name: 'Still me', about: 'About me' });
  });

  it('publishes my æternity address when I share it, and removes it when I stop', async () => {
    await service.updateMyProfile({ name: 'Me', aeAddress: 'ak_me' });
    expect(relay[ME]).toEqual({ name: 'Me', ae_address: 'ak_me' });

    await service.updateMyProfile({ aeAddress: undefined });
    expect(relay[ME]).toEqual({ name: 'Me' });
  });

  it.each([
    ['a name of spaces', { name: '   ' }],
    ['a name that is too long', { name: 'n'.repeat(51) }],
    ['a website that is no address', { website: 'my site' }],
  ])('refuses %s', async (_, edit) => {
    await expect(service.updateMyProfile(edit)).rejects.toThrow(/^Invalid/);
    expect(relay[ME]).toBeUndefined();
  });

  it('publishes nothing once chat is locked', async () => {
    unlocked = false;
    await expect(service.updateMyProfile({ name: 'Me' })).rejects.toThrow('Chat is locked');
    expect(relay[ME]).toBeUndefined();
  });
});

describe('reading profiles', () => {
  it('asks once for someone several parts of the page need, then remembers them', async () => {
    relay.bob = { name: 'Bob', ae_address: 'ak_bob' };
    const read = await Promise.all([service.getProfile('bob'), service.getProfile('bob')]);

    expect(read.map((profile) => profile?.aeAddress)).toEqual(['ak_bob', 'ak_bob']);
    expect((await service.getProfile('bob'))?.name).toBe('Bob');
    expect(requests).toBe(1);
  });

  it('reads many at once, leaving out those without a profile', async () => {
    relay.bob = { name: 'Bob' };
    const profiles = await service.fetchProfiles(['bob', 'nobody']);

    expect([...profiles].map(([pubkey, { name }]) => [pubkey, name])).toEqual([['bob', 'Bob']]);
    expect((await service.fetchProfiles([])).size).toBe(0);
    expect(requests).toBe(1);
  });
});
