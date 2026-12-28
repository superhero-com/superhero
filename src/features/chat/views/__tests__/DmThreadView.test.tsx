import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import {
  MemoryRouter, Outlet, Route, Routes,
} from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { AccountsService } from '@/api/generated';
import { formatAddress } from '@/utils/address';
import type { NostrEvent } from '../../core/types';
import { contactsAtom } from '../../domains/contacts/contacts.state';
import { profilesAtom } from '../../domains/profiles/profiles.state';
import { hexToNpub } from '../../utils/converters';
import { shortenNpub } from '../../utils/formatters';
import { totalUnreadCountAtom, unreadCountsAtom } from '../../domains/conversations/conversations.state';
import { incrementUnreadCount, loadUnreadCounts } from '../../domains/conversations/conversations.storage';
import { DirectMessageService } from '../../domains/direct-messages/dm.service';
import { dmMessagesAtom } from '../../domains/direct-messages/dm.state';
import type { NostrIdentityProvider } from '../../identity/nostr-identity';
import type { NostrClient } from '../../nostr/nostr-client';
import { ChatContext, type ChatContextValue } from '../../provider/chat.provider';
import { clearChatStore, setChatStore } from '../../storage/chat-store';
import { createInMemoryKeyValueStore } from '../../storage/kv-store';
import DmThreadView from '../DmThreadView';

const ME = 'e'.repeat(64);
const PEER = 'a'.repeat(64);
const WALLET = `ak_${'Q'.repeat(50)}`;
const NPUB = hexToNpub(PEER);

const relay = vi.hoisted(() => ({ publish: vi.fn<() => Promise<string>>() }));
const session = vi.hoisted(() => ({
  isUnlocked: true, isUnlocking: false, canUnlock: true, error: null, unlock: vi.fn(),
}));
vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: 'ak_me' }) }));
vi.mock('../../hooks/useRoomSession', () => ({ useRoomSession: () => session }));

const service = new DirectMessageService(
  { publishEvent: relay.publish } as unknown as NostrClient,
  {
    getPublicKey: async () => ME,
    nip04Encrypt: async (_to: string, text: string) => text,
  } as NostrIdentityProvider,
);
const receive = (id: string, text: string, sentAt: number) => (
  service.processIncomingDM({
    id, kind: 4, pubkey: PEER, tags: [['p', ME]], content: '', created_at: sentAt, sig: '',
  } as NostrEvent, text, PEER)
);

/** Opens the thread as a fresh page load does: only what the device kept is there. */
function openThread(chat: Partial<ChatContextValue> = {}, store = createStore()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <Provider store={store}>
      <ChatContext.Provider
        value={{
          isConnected: true, error: null, dmService: service, profileService: null, ...chat,
        } as ChatContextValue}
      >
        <MemoryRouter initialEntries={[`/chat/dm/${PEER}`]}>
          <Routes>
            <Route element={<Outlet context={{}} />}>
              <Route path="/chat/dm/:address" element={<DmThreadView />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </ChatContext.Provider>
    </Provider>,
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  return view;
}
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
const sendButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send message' });
const write = (text: string) => fireEvent.change(box(), { target: { value: text } });
/** Signing comes before the relay, so a message sent by mistake reaches it only after a moment. */
const wouldHaveSent = () => act(() => new Promise<void>((resolve) => {
  setTimeout(resolve, 20);
}));
/** The thread without the box, where a sent text also shows while it is on its way. */
const thread = () => within(document.querySelector<HTMLElement>('.chat-message-list')!);

beforeEach(() => {
  vi.spyOn(AccountsService, 'resolveByNostr').mockResolvedValue([]);
  setChatStore(createInMemoryKeyValueStore());
  session.isUnlocked = true;
  relay.publish.mockResolvedValue('sent-1');
});

describe('a direct message thread', () => {
  it('resolves a reopened chat by public key and shows both IDs under the linked name', async () => {
    vi.mocked(AccountsService.resolveByNostr).mockResolvedValue([
      { nostr_pubkey: PEER, address: WALLET, chain_name: 'alice.chain' },
    ]);
    const store = createStore();
    store.set(contactsAtom, { [PEER]: { pubkey: PEER, npub: NPUB, nickname: 'Alias' } });
    store.set(profilesAtom, { [PEER]: { name: 'someoneelse.chain', aeAddress: 'ak_other' } });
    openThread({}, store);
    const header = within(screen.getByRole('banner'));
    expect(await header.findByText('alice.chain')).toBeVisible();
    expect(AccountsService.resolveByNostr).toHaveBeenCalledWith({ pubkeys: PEER });
    expect(header.getByTitle(WALLET)).toHaveTextContent(formatAddress(WALLET, 6));
    expect(header.getByTitle(NPUB)).toHaveTextContent(shortenNpub(NPUB));
    expect(thread().getByRole('heading')).toHaveTextContent('alice.chain');
  });

  it('puts the wallet first when it has no chain name, without repeating it', async () => {
    vi.mocked(AccountsService.resolveByNostr).mockResolvedValue([
      { nostr_pubkey: PEER, address: WALLET, chain_name: null },
    ]);
    const store = createStore();
    store.set(profilesAtom, { [PEER]: { name: 'Other name' } });
    openThread({}, store);
    const header = within(screen.getByRole('banner'));
    expect(await header.findByTitle(WALLET)).toBeVisible();
    expect(header.getAllByRole('button').map((el) => el.title)).toEqual([WALLET, NPUB]);
    expect(thread().getByRole('heading')).toHaveTextContent(formatAddress(WALLET, 6));
  });

  it('still opens by npub when the account lookup is offline', async () => {
    vi.mocked(AccountsService.resolveByNostr).mockRejectedValue(new Error('Offline'));
    openThread();
    await waitFor(() => expect(AccountsService.resolveByNostr).toHaveBeenCalledOnce());
    const header = within(screen.getByRole('banner'));
    expect(header.getByTitle(NPUB)).toHaveTextContent(shortenNpub(NPUB));
    expect(header.getAllByRole('button')).toHaveLength(1);
    expect(box()).toBeEnabled();
  });

  it('shows a sent message once, empties the box, and has it after a reload', async () => {
    const { unmount } = openThread();
    expect(screen.getByText('Send a direct message to this superhero.')).toBeInTheDocument();

    write('  Hello!  ');
    fireEvent.click(sendButton());

    expect(await thread().findByText('Hello!')).toBeInTheDocument();
    expect(box()).toHaveValue('');
    unmount();

    openThread();
    expect(await thread().findAllByText('Hello!')).toHaveLength(1);
  });

  it('says why a message was not sent and keeps it in the box to try again', async () => {
    relay.publish.mockRejectedValueOnce(new Error('The relay is down.'));
    openThread();

    write('Hello!');
    fireEvent.click(sendButton());

    expect(await screen.findByText('The relay is down.')).toBeInTheDocument();
    expect(box()).toHaveValue('Hello!');

    fireEvent.click(sendButton());
    expect(await thread().findByText('Hello!')).toBeInTheDocument();
    expect(screen.queryByText('The relay is down.')).not.toBeInTheDocument();
  });

  it('keeps what is typed while the message before it is on its way, and sends that one once', async () => {
    let confirm: (id: string) => void = () => {};
    relay.publish.mockImplementation(() => new Promise((resolve) => { confirm = resolve; }));
    openThread();

    write('First');
    fireEvent.click(sendButton());
    fireEvent.keyDown(box(), { key: 'Enter' });
    write('Second');
    await waitFor(() => expect(relay.publish).toHaveBeenCalled());
    await wouldHaveSent();
    confirm('sent-1');

    expect(await thread().findByText('First')).toBeInTheDocument();
    expect(box()).toHaveValue('Second');
    expect(relay.publish).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when only spaces were typed', async () => {
    openThread();

    write('   ');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await wouldHaveSent();

    expect(sendButton()).toBeDisabled();
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it.each([
    [null, /Connecting to the chat network/],
    ['relay down', /Can’t reach the chat network/],
  ])('holds messages back while the network is away (%s)', async (error, notice) => {
    openThread({ isConnected: false, error });

    write('Hello!');
    fireEvent.keyDown(box(), { key: 'Enter' });
    await wouldHaveSent();

    expect(screen.getByText(notice)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
    expect(box()).toHaveValue('Hello!');
    expect(relay.publish).not.toHaveBeenCalled();
  });

  it('shows earlier messages in the order they were sent, not the order they arrived', async () => {
    await receive('d2', 'Second', 200);
    await receive('d1', 'First', 100);
    openThread();

    await thread().findByText('First');
    const texts = thread().getAllByText(/First|Second/).map((node) => node.textContent);
    expect(texts).toEqual(['First', 'Second']);
  });

  it.each([
    ['opened', false],
    ['open already when chat is unlocked', true],
  ])('clears the unread badge of a thread that is %s, for good', async (_case, openFirst) => {
    await incrementUnreadCount(`dm_${PEER}`);
    const store = createStore();

    if (openFirst) openThread({}, store);
    const counts = await loadUnreadCounts();
    act(() => store.set(unreadCountsAtom, counts));
    if (!openFirst) openThread({}, store);

    await waitFor(() => expect(store.get(totalUnreadCountAtom)).toBe(0));
    await waitFor(async () => expect(await loadUnreadCounts()).toEqual({ [`dm_${PEER}`]: 0 }));
  });

  it('keeps a message away from the account that unlocked chat while it was being sent', async () => {
    let confirm: (id: string) => void = () => {};
    relay.publish.mockImplementation(() => new Promise((resolve) => { confirm = resolve; }));
    const store = createStore();
    openThread({}, store);
    write('Hello!');
    fireEvent.click(sendButton());
    await waitFor(() => expect(relay.publish).toHaveBeenCalled());

    const theirs = createInMemoryKeyValueStore();
    setChatStore(theirs);
    confirm('sent-1');

    await waitFor(() => expect(box()).toHaveValue(''));
    expect(store.get(dmMessagesAtom)).toEqual({});
    expect(await theirs.getAllKeys()).toEqual([]);
  });

  it('does not show a thread that was still opening when chat locked', async () => {
    await receive('d1', 'Secret', 100);
    const store = createStore();
    openThread({}, store);

    clearChatStore();
    await wouldHaveSent();

    expect(store.get(dmMessagesAtom)).toEqual({});
  });

  it('offers only to unlock while chat is locked', () => {
    session.isUnlocked = false;
    openThread();

    expect(screen.getByText('Unlock chat to read and send messages.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock chat' }));
    expect(session.unlock).toHaveBeenCalled();
  });
});
