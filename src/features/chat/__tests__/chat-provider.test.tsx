import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { Provider, createStore, useAtomValue } from 'jotai';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { ChatProvider } from '../provider/chat.provider';
import { useChat } from '../hooks/useChat';
import { dmMessagesAtom } from '../domains/direct-messages/dm.state';
import { saveMessages } from '../domains/direct-messages/dm.storage';
import { totalUnreadCountAtom, unreadCountsAtom } from '../domains/conversations/conversations.state';
import { saveChatManifest } from '../domains/conversations/conversations.storage';
import { activeConversationIdAtom } from '../domains/ui.state';
import { clearChatStore, setChatStore } from '../storage/chat-store';
import { createInMemoryKeyValueStore, type KeyValueStore } from '../storage/kv-store';
import type { DirectMessage, NostrEvent, NostrFilter } from '../core/types';

const identity = {
  getPublicKey: async () => 'me',
  nip04Decrypt: async (_peer: string, content: string) => content,
};
const UNLOCKED = { pubkey: 'me', identity, isUnlocked: true };
const OTHER_UNLOCKED = { ...UNLOCKED, pubkey: 'other' };
const LOCKED = { pubkey: null, identity: null, isUnlocked: false };

const mocks = vi.hoisted(() => ({
  account: 'ak_me' as string | undefined,
  session: null as unknown,
  store: null as unknown,
  fetchEvents: vi.fn(),
  subscribe: vi.fn(),
  noop: () => {},
  clients: 0,
}));

vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: mocks.account }) }));
vi.mock('../hooks/useRoomSession', () => ({ useRoomSession: () => mocks.session }));
vi.mock('../hooks/useChatServiceWorker', () => ({ useChatServiceWorker: () => {} }));
vi.mock('../session/room-session', () => ({
  roomKeySession: { keys: { privateKey: 'key' } },
  lockRoomSession: vi.fn(),
}));
vi.mock('../storage/message-storage-key', () => ({ deriveMessageStorageKey: async () => ({}) }));
vi.mock('../storage/encrypted-kv-store', () => ({ createEncryptedKeyValueStore: (inner: unknown) => inner }));
vi.mock('../storage/kv-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage/kv-store')>()),
  createIndexedDbKeyValueStore: () => mocks.store,
}));
vi.mock('../nostr/nostr-client', () => ({
  NostrClient: class {
    constructor() { mocks.clients += 1; }

    fetchEvents = mocks.fetchEvents;

    subscribe = mocks.subscribe;

    on = mocks.noop;

    destroy = mocks.noop;

    updateRelays = mocks.noop;
  },
}));

const stored: DirectMessage = {
  id: 'm1',
  type: 'dm',
  content: 'hello from before',
  timestamp: 1,
  fromPubkey: 'peer',
  toPubkey: 'me',
  isFromMe: false,
} as DirectMessage;

const Probe = () => {
  const { isConnected, error } = useChat();
  const messages = useAtomValue(dmMessagesAtom);
  return (
    <div data-testid="state">
      {JSON.stringify({ isConnected, error, messages: messages.peer?.length ?? 0 })}
    </div>
  );
};

const state = () => JSON.parse(screen.getByTestId('state').textContent || '{}');
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const device = () => mocks.store as KeyValueStore;
const ui = () => (
  <ChatProvider><Probe /></ChatProvider>
);

const renderChat = async (store = createStore()) => {
  const view = render(<Provider store={store}>{ui()}</Provider>);
  await flush();
  return {
    store,
    become: async (account: string | undefined, session: unknown) => {
      Object.assign(mocks, { account, session });
      view.rerender(<Provider store={store}>{ui()}</Provider>);
      await flush();
    },
    unmount: view.unmount,
  };
};

beforeEach(async () => {
  vi.useFakeTimers();
  mocks.account = 'ak_me';
  mocks.session = UNLOCKED;
  mocks.clients = 0;
  mocks.fetchEvents.mockReset();
  mocks.subscribe.mockReset();
  const store = createInMemoryKeyValueStore();
  mocks.store = store;
  setChatStore(store as KeyValueStore);
  await saveChatManifest({ dm_peer: { type: 'dm', pubkey: 'peer', lastActivity: 1 } });
  await saveMessages('peer', [stored]);
  clearChatStore();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ChatProvider startup', () => {
  it('keeps local history, shows the error and retries when no relay answers', async () => {
    mocks.fetchEvents.mockRejectedValueOnce(new Error('relay down')).mockResolvedValue([]);
    await renderChat();

    expect(state()).toEqual({ isConnected: false, error: 'relay down', messages: 1 });

    await flush(5000);
    expect(mocks.clients).toBe(2);
    expect(state()).toEqual({ isConnected: true, error: null, messages: 1 });
  });

  it('wipes the kept history and stops retrying when the session locks', async () => {
    mocks.fetchEvents.mockRejectedValue(new Error('relay down'));
    const { become } = await renderChat();
    expect(state().messages).toBe(1);

    await become('ak_me', LOCKED);
    expect(state()).toMatchObject({ isConnected: false, messages: 0 });

    await flush(60_000);
    expect(mocks.clients).toBe(1);
  });

  it('keeps the periodic refresh going after a failed refresh', async () => {
    mocks.fetchEvents.mockResolvedValue([]);
    await renderChat();
    expect(state().isConnected).toBe(true);
    const startupCalls = mocks.fetchEvents.mock.calls.length;

    mocks.fetchEvents.mockRejectedValueOnce(new Error('relay down'));
    await flush(500);
    expect(mocks.fetchEvents).toHaveBeenCalledTimes(startupCalls + 1);

    await flush(10_000);
    expect(mocks.fetchEvents).toHaveBeenCalledTimes(startupCalls + 2);
  });

  it('names kind 4 whenever it reads its own events, so the relay authenticates and returns sent DMs', async () => {
    mocks.fetchEvents.mockResolvedValue([]);
    await renderChat();
    await flush(500);

    const own = { authors: ['me'], kinds: [0, 4] };
    expect(mocks.fetchEvents).toHaveBeenCalledWith([own]);
    expect(mocks.subscribe).toHaveBeenCalledWith(expect.arrayContaining([own]));
    expect(mocks.fetchEvents).toHaveBeenLastCalledWith(expect.arrayContaining([own]));

    const reads = [...mocks.fetchEvents.mock.calls, ...mocks.subscribe.mock.calls]
      .flatMap(([filters]: [NostrFilter[]]) => filters);
    expect(reads.filter((f) => f.authors?.includes('me') && !f.kinds)).toEqual([]);
  });
});

describe('whose chats the device keeps', () => {
  beforeEach(() => { mocks.fetchEvents.mockResolvedValue([]); });

  it.each([
    ['locks', 'ak_me'],
    ['logs out', undefined],
    ['switches to an account that does not open chat', 'ak_other'],
  ])('clears the screen of an account that %s, and has its chats when it is back', async (_case, account) => {
    const { become } = await renderChat();
    expect(state().messages).toBe(1);

    await become(account, LOCKED);
    expect(state()).toMatchObject({ isConnected: false, messages: 0 });

    await become('ak_me', UNLOCKED);
    expect(state()).toEqual({ isConnected: true, error: null, messages: 1 });
  });

  it.each([
    ['switched to directly', 'ak_other'],
    ['switched to after a lock', 'ak_me'],
  ])('removes them once an account %s opens chat', async (_case, lockedAccount) => {
    const { become } = await renderChat();

    await become(lockedAccount, LOCKED);
    await become('ak_other', LOCKED);
    await become('ak_other', OTHER_UNLOCKED);

    expect(state()).toEqual({ isConnected: true, error: null, messages: 0 });
    expect(await device().getAllKeys()).toEqual(['CHAT_OWNER']);
  });

  it('tries again by itself when removing them fails, and shows none of them meanwhile', async () => {
    const { become } = await renderChat();
    await become('ak_other', LOCKED);
    vi.spyOn(device(), 'multiRemove').mockRejectedValueOnce(new Error('disk busy'));

    await become('ak_other', OTHER_UNLOCKED);
    expect(state()).toEqual({ isConnected: false, error: 'disk busy', messages: 0 });

    await flush(5000);
    expect(state()).toEqual({ isConnected: true, error: null, messages: 0 });
    expect(await device().getAllKeys()).toEqual(['CHAT_OWNER']);
  });
});

describe('ChatProvider DM receive', () => {
  const PEER = 'a'.repeat(64);
  const OTHER = 'b'.repeat(64);
  const dm = (id: string, from = PEER, to = 'me'): NostrEvent => ({
    id, kind: 4, pubkey: from, tags: [['p', to]], content: id, created_at: 1, sig: '',
  });
  const isProfileLookup = (filters: NostrFilter[]) => (
    filters.length === 1 && filters[0].kinds?.[0] === 0 && filters[0].authors?.[0] === PEER
  );

  it('does not hold DMs behind a profile lookup, and looks each peer up once', async () => {
    mocks.fetchEvents.mockImplementation(async (filters: NostrFilter[]) => {
      if (isProfileLookup(filters)) return new Promise(() => {});
      return filters[0]['#p'] ? [dm('d1'), dm('d2'), dm('d3')] : [];
    });
    const { store } = await renderChat();
    await flush(100);

    expect(store.get(dmMessagesAtom)[PEER]?.map((m) => m.content)).toEqual(['d1', 'd2', 'd3']);
    const lookups = (fn: typeof mocks.subscribe) => (
      fn.mock.calls.filter(([filters]) => isProfileLookup(filters))
    );
    expect(lookups(mocks.fetchEvents)).toHaveLength(1);
    expect(lookups(mocks.subscribe)).toHaveLength(1);
  });

  it('counts a message as unread once, although relays send the history at every start', async () => {
    mocks.fetchEvents.mockImplementation(async (filters: NostrFilter[]) => (
      filters[0]['#p'] ? [dm('d1'), dm('d2')] : []
    ));
    const first = await renderChat();
    await flush(100);
    expect(first.store.get(totalUnreadCountAtom)).toBe(2);
    first.unmount();

    const afterReload = await renderChat();
    await flush(100);
    expect(afterReload.store.get(totalUnreadCountAtom)).toBe(2);
  });

  it('counts neither own messages nor those of the open chat as unread', async () => {
    mocks.fetchEvents.mockImplementation(async (filters: NostrFilter[]) => (
      filters[0]['#p'] ? [dm('theirs'), dm('from-other', OTHER)] : [dm('mine', 'me', OTHER)]
    ));
    const store = createStore();
    store.set(activeConversationIdAtom, `dm_${PEER}`);
    await renderChat(store);
    await flush(100);

    expect(store.get(dmMessagesAtom)[OTHER]?.map((m) => m.content)).toEqual(['mine', 'from-other']);
    expect(store.get(dmMessagesAtom)[PEER]?.map((m) => m.content)).toEqual(['theirs']);
    expect(store.get(unreadCountsAtom)).toEqual({ [`dm_${OTHER}`]: 1 });
  });
});
