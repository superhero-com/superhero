import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { AccountsService, RoomsService, RoomViewDto } from '@/api/generated';
import type { DirectMessage } from '../../core/types';
import { contactsAtom } from '../../domains/contacts/contacts.state';
import { unreadCountsAtom } from '../../domains/conversations/conversations.state';
import { dmMessagesAtom } from '../../domains/direct-messages/dm.state';
import { profilesAtom } from '../../domains/profiles/profiles.state';
import { ChatContext, type ChatContextValue } from '../../provider/chat.provider';
import { hexToNpub } from '../../utils/converters';
import { ChatSidebar } from '../ChatSidebar';

const ME = 'e'.repeat(64);
const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);
const STRANGER = 'c'.repeat(64);

const account = vi.hoisted(() => ({ activeAccount: 'ak_me' as string | null }));
vi.mock('@/hooks', () => ({ useAccount: () => account }));
vi.mock('../../hooks/useRoomSession', () => ({
  useRoomSession: () => ({ isUnlocked: true, canUnlock: true, error: null }),
}));

vi.mock('../RoomDirectory', () => ({ RoomDirectory: () => <div>Public rooms</div> }));

const message = (content: string, createdAt: number) => ({
  id: content, type: 'dm', content, createdAt, timestamp: createdAt, status: { type: 'delivered', at: createdAt },
}) as DirectMessage;
const room = (symbol: string): RoomViewDto => ({
  sale_address: `ct_${symbol}`,
  token_address: `ct_token_${symbol}`,
  symbol,
  is_private: true,
  min_token_threshold: '1',
  is_community: true,
  role: RoomViewDto.role.MEMBER,
  relay_state: RoomViewDto.relay_state.ADDED,
  member_pubkey: ME,
  readable: true,
});

function renderSidebar(
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const store = createStore();
  store.set(contactsAtom, {
    [ALICE]: { pubkey: ALICE, npub: hexToNpub(ALICE), nickname: 'My friend' },
    [BOB]: { pubkey: BOB, npub: hexToNpub(BOB), nickname: 'Bob' },
  });
  store.set(profilesAtom, { [ALICE]: { name: 'Alice' } });
  store.set(dmMessagesAtom, {
    // Relays send stored messages newest first, but not all of them at once.
    [ALICE]: [
      message('Hi, it is Alice', 1000), message('See you at noon', 5000), message('On my way', 4000),
    ],
    [BOB]: [message('Lunch?', 3000)],
    [STRANGER]: [message('gm', 2000)],
    [ME]: [message('Note to self', 9000)],
  });
  store.set(unreadCountsAtom, { [`dm_${ALICE}`]: 2, [`dm_${BOB}`]: 120 });
  const chat = { pubkey: ME, refreshData: async () => {} } as ChatContextValue;
  render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <ChatContext.Provider value={chat}>
          <MemoryRouter><ChatSidebar isInbox onStartChat={() => {}} /></MemoryRouter>
        </ChatContext.Provider>
      </Provider>
    </QueryClientProvider>,
  );
}
const rows = () => within(screen.getByRole('list')).queryAllByRole('link');
const names = () => rows().map((row) => row.querySelector('.chat-row-title')!.textContent);
const row = (name: string) => rows().find((link) => link.textContent?.includes(name))!;
const search = (value: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });

beforeEach(() => {
  account.activeAccount = 'ak_me';
  vi.spyOn(RoomsService, 'listEligibleRooms')
    .mockResolvedValue({ items: [room('HERO')] } as any);
});

describe('chat list', () => {
  it('finds a previously opened chat by either public ID or name without uploading contacts', () => {
    const lookup = vi.spyOn(AccountsService, 'resolveByNostr').mockResolvedValue([]);
    const client = new QueryClient();
    client.setQueryData(['nostr-accounts', [ALICE]], [
      { nostr_pubkey: ALICE, address: 'ak_abc123', chain_name: 'hero123.chain' },
    ]);
    renderSidebar(client);
    ['Hero123.chain', 'ak_abc123', hexToNpub(ALICE), 'Alice'].forEach((term) => {
      search(term);
      expect(names()).toEqual(['hero123.chain']);
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('puts communities first, then people by their latest message', async () => {
    renderSidebar();
    await screen.findByText('#HERO');

    const stranger = expect.stringMatching(/^npub1.*\.\.\./);
    expect(names()).toEqual(['#HERO', 'Alice', 'Bob', stranger]);
  });

  it('previews the latest message and opens its thread', () => {
    renderSidebar();

    expect(row('Alice')).toHaveTextContent('See you at noon');
    expect(row('Alice')).not.toHaveTextContent(/Hi, it is Alice|On my way/);
    expect(row('Alice')).toHaveAttribute('href', `/chat/dm/${ALICE}`);
  });

  it('shows how many messages are unread', () => {
    renderSidebar();

    expect(within(row('Alice')).getByLabelText('2 unread messages')).toHaveTextContent('2');
    expect(within(row('Bob')).getByLabelText('120 unread messages')).toHaveTextContent('99+');
  });

  it('narrows the list to people or communities', async () => {
    renderSidebar();
    await screen.findByText('#HERO');

    fireEvent.click(screen.getByRole('button', { name: /^Communities/ }));
    expect(names()).toEqual(['#HERO']);
    fireEvent.click(screen.getByRole('button', { name: /^Direct/ }));
    expect(names()).toHaveLength(3);
    expect(names()).not.toContain('#HERO');
  });

  it.each([
    ['a name', 'aLiCe', ['Alice']],
    ['a message', 'lunch', ['Bob']],
    ['a community', 'hero', ['#HERO']],
  ])('finds chats by %s', async (_by, query, found) => {
    renderSidebar();
    await screen.findByText('#HERO');

    search(query);

    expect(names()).toEqual(found);
  });

  it('says so when nothing matches, and lists everything again once cleared', async () => {
    renderSidebar();
    await screen.findByText('#HERO');

    search('nobody');
    expect(screen.getByText('No matches found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear chat search' }));
    expect(names()).toHaveLength(4);
  });

  it('allows public discovery without exposing conversations or checking membership when signed out', () => {
    account.activeAccount = null;
    renderSidebar();

    expect(screen.getByText('Public rooms')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByText('On my way')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New message' })).toBeEnabled();
    expect(RoomsService.listEligibleRooms).not.toHaveBeenCalled();
  });
});
