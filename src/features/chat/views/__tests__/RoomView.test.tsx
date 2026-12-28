import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import {
  MemoryRouter, Route, Routes, useLocation,
} from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { RoomsService, RoomViewDto } from '@/api/generated';
import { nostrLinkStatusAtom } from '@/features/nostr-link/state';
import { GatedRoomPublishError } from '../../nostr/gated-room-error';
import RoomView from '../RoomView';

const SALE = 'ct_sale';
const { ADDED, PENDING_ADD, REMOVED } = RoomViewDto.relay_state;

const relay = vi.hoisted(() => ({ send: vi.fn(), history: vi.fn() }));
const session = vi.hoisted(() => ({
  identity: {}, pubkey: 'me', isUnlocked: true, isUnlocking: false, canUnlock: true, error: null, unlock: vi.fn(),
}));
// The account is a wallet on this device.
vi.mock('@/features/wallet/manifest-store', () => ({ indexForAddress: () => 0 }));
vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: 'ak_me' }) }));
vi.mock('../../hooks/useRoomSession', () => ({ useRoomSession: () => session }));
vi.mock('../../hooks/useRoomsConfig', () => ({
  useRoomsConfig: () => ({ relayUrl: 'wss://relay.test', error: null, refetch: () => {} }),
}));
vi.mock('../../nostr/gated-room', async () => ({
  GatedRoomPublishError: (await import('../../nostr/gated-room-error')).GatedRoomPublishError,
  GatedRoomClient: function GatedRoomClient() {
    return {
      relayPubkey: null,
      getGroupMetadata: async () => null,
      fetchRoomHistory: relay.history,
      sendRoomMessage: relay.send,
      subscribeRoom: async () => ({ close: () => {} }),
      close: () => {},
    };
  },
}));

/** What the rooms API answers now: the account's own row, or nothing when it may not join. */
let membership: RoomViewDto | null;
const member = (fields: Partial<RoomViewDto> = {}): RoomViewDto => ({
  sale_address: SALE,
  token_address: 'ct_token',
  symbol: 'HERO',
  is_private: false,
  min_token_threshold: '1000',
  is_community: true,
  role: RoomViewDto.role.MEMBER,
  relay_state: ADDED,
  member_pubkey: 'me',
  readable: true,
  ...fields,
});
const joining = () => member({ relay_state: PENDING_ADD, readable: false });

const Location = () => <p>{`at ${useLocation().pathname}`}</p>;
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function openRoom() {
  const store = createStore();
  store.set(nostrLinkStatusAtom, 'checking');
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <MemoryRouter initialEntries={[`/chat/${SALE}`]}>
          <Routes>
            <Route path="/chat/:saleAddress" element={<RoomView />} />
            <Route path="*" element={<Location />} />
          </Routes>
        </MemoryRouter>
      </Provider>
    </QueryClientProvider>,
  );
  await flush();
  return store;
}
const box = () => screen.queryByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.useFakeTimers();
  membership = member();
  session.isUnlocked = true;
  relay.history.mockResolvedValue([]);
  relay.send.mockResolvedValue('sent-1');
  vi.spyOn(RoomsService, 'listEligibleRooms')
    .mockImplementation((async () => ({ items: membership ? [membership] : [] })) as any);
  vi.spyOn(RoomsService, 'recheckRoomAccess').mockResolvedValue({} as any);
});

describe('who can post in a token room', () => {
  it('lets a member write, and shows the message once', async () => {
    await openRoom();

    fireEvent.change(box()!, { target: { value: 'gm holders' } });
    click('Send message');
    await flush();

    expect(relay.send).toHaveBeenCalledWith(SALE, 'gm holders');
    expect(screen.getAllByText('gm holders')).toHaveLength(1);
    expect(box()).toHaveValue('');
  });

  it('keeps the text and says why when the room refuses the message', async () => {
    relay.send.mockRejectedValue(new Error('blocked: slow down'));
    await openRoom();

    fireEvent.change(box()!, { target: { value: 'gm holders' } });
    click('Send message');
    await flush();

    expect(screen.getByText('blocked: slow down')).toBeInTheDocument();
    expect(box()).toHaveValue('gm holders');
  });

  it('says it is checking, not that tokens are missing, until the answer is known', async () => {
    let answer: (rooms: unknown) => void = () => {};
    vi.mocked(RoomsService.listEligibleRooms)
      .mockImplementation(() => new Promise((resolve) => { answer = resolve; }) as any);
    await openRoom();

    expect(screen.getByText('Checking access…')).toBeInTheDocument();
    expect(screen.queryByText(/You need the community token/)).not.toBeInTheDocument();
    expect(box()).not.toBeInTheDocument();

    answer({ items: [member()] });
    await flush();
    expect(box()).toBeInTheDocument();
  });

  it('sends someone without the token to its page to buy it', async () => {
    membership = null;
    await openRoom();

    expect(screen.getByText(/You need the community token/)).toBeInTheDocument();
    expect(box()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'View token' }));
    expect(screen.getByText(`at /trends/tokens/${SALE}`)).toBeInTheDocument();
  });

  it('asks a holder to link a chat key first, and opens the room once linked', async () => {
    membership = member({ member_pubkey: null, readable: false, relay_state: PENDING_ADD });
    const store = await openRoom();

    click('Link key to join');
    expect(store.get(nostrLinkStatusAtom)).toBe('prompt');

    membership = member();
    await act(async () => { store.set(nostrLinkStatusAtom, 'linked'); });
    await flush();
    expect(box()).toBeInTheDocument();
  });

  it('opens by itself once access is set up, asking the server to hurry only once', async () => {
    membership = joining();
    await openRoom();
    expect(screen.getByText(/Joining the room/)).toBeInTheDocument();
    await flush(30_000);
    expect(RoomsService.recheckRoomAccess).toHaveBeenCalledTimes(1);
    expect(RoomsService.recheckRoomAccess).toHaveBeenCalledWith({
      saleAddress: SALE, requestBody: { address: 'ak_me' },
    });

    membership = member();
    await flush(15_000);
    expect(box()).toBeInTheDocument();
  });

  it('stops asking about an access that never comes, but checks again on request', async () => {
    membership = joining();
    await openRoom();
    await flush(11 * 60_000);
    const asked = vi.mocked(RoomsService.listEligibleRooms).mock.calls.length;
    await flush(10 * 60_000);
    expect(RoomsService.listEligibleRooms).toHaveBeenCalledTimes(asked);

    membership = member();
    click('Check again');
    await flush();
    expect(box()).toBeInTheDocument();
  });

  it('asks a member to unlock chat before writing', async () => {
    session.isUnlocked = false;
    await openRoom();

    expect(box()).not.toBeInTheDocument();
    click('Unlock chat');
    expect(session.unlock).toHaveBeenCalled();
  });

  it('tells someone the private room turned away that it is for members', async () => {
    membership = member({ is_private: true, readable: false, relay_state: REMOVED });
    relay.history.mockRejectedValue(new GatedRoomPublishError('auth-required: members only'));
    await openRoom();

    expect(screen.getByText(/Only members can read and post/)).toBeInTheDocument();
    expect(box()).not.toBeInTheDocument();
  });
});
