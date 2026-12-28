// @vitest-environment jsdom
import {
  render, screen, fireEvent, waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Provider, createStore } from 'jotai';
import {
  beforeEach, describe, it, vi, expect,
} from 'vitest';
import { nostrLinkStatusAtom } from '@/features/nostr-link/state';
import { FeaturedRoom, RoomDirectory } from '../components/RoomDirectory';
import { MemberRow } from '../components/MemberRow';
import { formatThresholdDigits } from '../utils/formatters';
import RoomView from '../views/RoomView';

const state = vi.hoisted(() => ({
  account: '',
  locked: false,
  offline: false,
  unlock: vi.fn(),
  retry: vi.fn(),
  send: vi.fn(),
  rooms: vi.fn(),
  tokens: vi.fn(),
  find: vi.fn(),
  recheck: vi.fn(),
}));

// The account is a wallet on this device.
vi.mock('@/features/wallet/manifest-store', () => ({ indexForAddress: () => 0 }));
vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: state.account }) }));
vi.mock('@/api/generated', () => ({
  TokensService: { listAll: state.tokens, findByAddress: state.find },
  RoomsService: { listEligibleRooms: state.rooms, recheckRoomAccess: state.recheck },
}));
vi.mock('@/features/nostr-link', async () => ({
  ...await import('@/features/nostr-link/state'),
  useRequestNostrLinkPrompt: vi.fn(),
}));
vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect wallet</button>,
}));
vi.mock('../hooks/useRoomSession', () => ({
  useRoomSession: () => ({
    isUnlocked: !state.locked, unlock: state.unlock, canUnlock: true,
  }),
}));
vi.mock('../hooks/useGatedRoom', () => ({
  useGatedRoom: (_address: string, options: { readable: boolean }) => ({
    messages: [],
    isReady: !state.offline,
    access: options.readable ? 'ok' : 'not-member',
    canPost: options.readable,
    needsUnlock: state.locked && options.readable,
    sendMessage: state.send,
    unavailable: state.offline,
    error: state.offline ? new Error('Missing relay') : null,
    retry: state.retry,
  }),
}));

const music = {
  symbol: 'MUSIC', sale_address: 'ct_sale', holders_count: 9, decimals: '18',
};
const member = {
  ...music, readable: true, relay_state: 'added', member_pubkey: 'a'.repeat(64),
};
const setup = (route = '/chat/ct_sale') => {
  const store = createStore();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route
              path="/chat"
              element={(
                <>
                  <FeaturedRoom />
                  <RoomDirectory />
                </>
)}
            />
            <Route path="/chat/:saleAddress" element={<RoomView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </Provider>,
  );
  return store;
};

describe('community discovery and access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.account = 'ak_user';
    state.locked = false;
    state.offline = false;
    state.rooms.mockResolvedValue({ items: [] });
    state.find.mockResolvedValue(music);
    state.tokens.mockResolvedValue({ items: [music], meta: { totalPages: 1 } });
    state.recheck.mockResolvedValue(undefined);
  });

  it('uses the real sale address, accepts a leading # and separates holders from members', async () => {
    state.account = '';
    setup('/chat');
    const cover = await screen.findByRole('link', { name: 'Explore room' });
    expect(cover).toHaveAttribute('href', '/chat/ct_sale');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' #music ' } });
    await waitFor(() => expect(state.tokens).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'music' }),
    ));
    expect(await screen.findByRole('link', { name: /#MUSIC 9 token holders/ }))
      .toHaveAttribute('href', '/chat/ct_sale');
    fireEvent.click(cover);
    expect(await screen.findByRole('button', { name: 'Connect wallet' })).toBeVisible();
    expect(state.rooms).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('shows membership and opens directly for a known holder', async () => {
    state.rooms.mockResolvedValue({ items: [member] });
    setup('/chat');
    expect(await screen.findByRole('link', { name: 'Open room' })).toBeVisible();
    expect(await screen.findByText('Member')).toBeVisible();
  });

  it('links to the correct community when ineligible and can recheck', async () => {
    setup();
    expect(await screen.findByText('Hold #MUSIC to post here.')).toBeVisible();
    expect(screen.getByText('View token')).toHaveAttribute('href', '/trends/tokens/ct_sale');
    state.rooms.mockResolvedValue({ items: [member] });
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('textbox')).toBeVisible();
  });

  it('offers to link the chat key for eligible holders without one', async () => {
    state.rooms.mockResolvedValue({
      items: [{ ...member, member_pubkey: null, readable: false }],
    });
    const store = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Link key to join' }));
    expect(store.get(nostrLinkStatusAtom)).toBe('prompt');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('waits for membership provisioning before allowing posts', async () => {
    state.rooms.mockResolvedValue({
      items: [{ ...member, relay_state: 'pending_add', readable: false }],
    });
    setup();
    expect(await screen.findByText(/Joining the room/)).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(state.recheck).toHaveBeenCalled();
  });

  it('requires unlocking before composing', async () => {
    state.rooms.mockResolvedValue({ items: [member] });
    state.locked = true;
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock chat' }));
    expect(state.unlock).toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('offers an editable starter in an empty #MUSIC room without sending it', async () => {
    state.rooms.mockResolvedValue({ items: [member] });
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /conversation starter/ }));
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('What’s everyone listening to today?');
    fireEvent.change(input, { target: { value: 'My playlist' } });
    expect(state.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(state.send).toHaveBeenCalledWith('My playlist');
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('does not recommend acquiring tokens when membership checks fail', async () => {
    state.rooms.mockRejectedValueOnce(new Error('Unavailable'));
    setup();
    expect(await screen.findByText(/Couldn’t check your membership/)).toBeVisible();
    expect(screen.queryByText('View token')).toBeNull();
  });

  it('offers public posts and retry when the server has no room relay', async () => {
    state.offline = true;
    setup();
    expect(await screen.findByText(/public #MUSIC feed/)).toBeVisible();
    expect(screen.getByText('See public posts')).toHaveAttribute('href', '/trends/tokens/ct_sale');
    fireEvent.click(screen.getByText('Try again'));
    expect(state.retry).toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens a direct thread only for another linked member', () => {
    const person = {
      pubkey: member.member_pubkey,
      name: 'Alex',
      isAdmin: false,
      roles: [],
      isMe: false,
      isInvited: false,
    };
    render(
      <MemoryRouter>
        <MemberRow member={person} />
        <MemberRow member={{ ...person, isMe: true }} />
        <MemberRow member={{ ...person, isInvited: true }} />
        <MemberRow member={{ ...person, pubkey: null }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Message Alex' }))
      .toHaveAttribute('href', `/chat/dm/${person.pubkey}`);
  });

  it('only shows a token count when its precision is known', () => {
    expect(formatThresholdDigits('1000000000000000000', '18')).toBe('1');
    expect(formatThresholdDigits('123456', '2')).toBe('1,234.56');
    expect(formatThresholdDigits('1', '3')).toBe('0.001');
    expect(formatThresholdDigits('42', '0')).toBe('42');
    expect(formatThresholdDigits('1000000000000000000')).toBeNull();
  });
});
