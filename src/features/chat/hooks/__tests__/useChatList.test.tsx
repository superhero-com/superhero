import { fireEvent, render, screen } from '@testing-library/react';
import { npubEncode } from 'nostr-tools/nip19';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import type { NearbySummary } from '@/features/proximity/nearby-summary';
import type { NearbyRow } from '@/features/proximity/view';
import { formatAddress } from '@/utils/address';

import { ChatSidebar } from '../../components/ChatSidebar';
import { type ChatConversation, nearbyChatRows } from '../useChatList';

const MARIA_KEY = 'a'.repeat(64);
const ALEX_KEY = 'b'.repeat(64);
const DAN_KEY = 'c'.repeat(64);
const ALEX_ADDRESS = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';

const mocks = vi.hoisted(() => ({
  conversations: [] as unknown[],
  summary: {} as unknown,
}));

vi.mock('../useChat', () => ({ useChat: () => ({ refreshData: vi.fn(), pubkey: 'me' }) }));
vi.mock('../useConversations', () => ({
  useConversations: () => ({ conversations: mocks.conversations }),
}));
vi.mock('../useGatedRooms', () => ({
  useGatedRooms: () => ({ rooms: [], isLoading: false, refresh: vi.fn() }),
}));
vi.mock('../useRoomSession', () => ({ useRoomSession: () => ({ isUnlocked: true }) }));
vi.mock('../../components/EditProfileDialog', () => ({ EditProfileDialog: () => null }));
vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: 'ak_me' }) }));
vi.mock('@/features/proximity/nearby-summary', () => ({ useNearbySummary: () => mocks.summary }));

const near = (
  address: string,
  pubkey: string,
  name: string | null,
  match: NearbyRow['match'],
): NearbyRow => ({
  address, pubkey, name, level: match, override: null, match, place: '',
});
const MARIA = near('ak_maria', MARIA_KEY, 'maria.chain', 'neighborhood');
const ALEX = near(ALEX_ADDRESS, ALEX_KEY, null, 'city');
const ALEX_SHORT = formatAddress(ALEX_ADDRESS, 6);

/** A DM as `useConversations` gives it. */
const dm = (pubkey: string, name: string, text: string, at: number) => ({
  type: 'dm',
  unreadCount: 0,
  contact: { pubkey, npub: npubEncode(pubkey), nickname: name },
  lastMessage: { content: text, createdAt: at, isFromMe: false },
});

const summary = (overrides: Partial<NearbySummary> = {}): NearbySummary => ({
  available: true,
  status: 'nearby',
  nearby: [MARIA, ALEX],
  text: 'maria.chain and 1 other nearby',
  canMatch: true,
  showInChat: true,
  ...overrides,
});

function show(overrides?: Partial<NearbySummary>) {
  mocks.summary = summary(overrides);
  const ui = () => <MemoryRouter><ChatSidebar isInbox onStartChat={() => {}} /></MemoryRouter>;
  const view = render(ui());
  return (next: Partial<NearbySummary>) => {
    mocks.summary = summary(next);
    view.rerender(ui());
  };
}

const nearbyTab = () => screen.queryByRole('button', { name: /^Nearby/ });
/** The peers of the chats listed, top to bottom. */
const listed = () => screen.queryAllByRole('link')
  .map((link) => link.getAttribute('href')!)
  .filter((href) => href.startsWith('/chat/dm/'))
  .map((href) => href.slice('/chat/dm/'.length));

beforeEach(() => {
  mocks.conversations = [
    dm(DAN_KEY, 'dan.chain', 'Thanks for the tip', 2),
    dm(MARIA_KEY, 'maria.chain', 'Are you at the meetup too?', 1),
  ];
});

describe('nearbyChatRows', () => {
  it('keeps the closest-first order, showing the chat we have or a new one', () => {
    const existing: ChatConversation = {
      kind: 'dm',
      peerId: MARIA_KEY.toUpperCase(),
      address: 'npub1maria',
      displayName: 'maria.chain',
      chainName: null,
      bio: null,
      unreadCount: 2,
      lastMessageSentByMe: false,
      lastMessage: 'Are you at the meetup too?',
    };
    const rows = nearbyChatRows([MARIA, ALEX], [existing]);
    expect(rows).toEqual([
      { kind: 'dm', near: 'neighborhood', conversation: existing },
      {
        kind: 'dm',
        near: 'city',
        conversation: expect.objectContaining({
          peerId: ALEX_KEY,
          // Drawn from the npub, as the chat list draws the chat once it starts.
          address: npubEncode(ALEX_KEY),
          displayName: ALEX_SHORT,
          unreadCount: 0,
        }),
      },
    ]);
    // Nothing said yet, so the row offers to start the chat.
    expect(rows[1].conversation.lastMessage).toBeUndefined();
  });
});

describe('friends nearby in the chat list', () => {
  it('pins who is near above the chats, but not over a search or another tab', () => {
    show();
    const row = () => screen.queryByRole('link', { name: /^Friends nearby/ });
    expect(row()).toHaveAttribute('href', '/chat/nearby');
    expect(row()).toHaveTextContent('maria.chain and 1 other nearby');
    expect(listed()).toEqual([DAN_KEY, MARIA_KEY]);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dan' } });
    expect(row()).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /^Direct/ }));
    expect(row()).not.toBeInTheDocument();
  });

  it('lists who is near on their own tab, with how close they are', () => {
    show();
    expect(nearbyTab()).toHaveTextContent('2');
    fireEvent.click(nearbyTab()!);
    expect(nearbyTab()).toHaveAttribute('aria-pressed', 'true');
    expect(listed()).toEqual([MARIA_KEY, ALEX_KEY]);
    expect(screen.getByRole('link', { name: /maria\.chain.*Neighborhood/ })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'maria' } });
    expect(listed()).toEqual([MARIA_KEY]);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nobody' } });
    expect(screen.getByText('No matches found')).toBeInTheDocument();
  });

  it('keeps the tab, empty, while it checks again', () => {
    const update = show();
    fireEvent.click(nearbyTab()!);
    update({ status: 'checking', nearby: [], text: 'Checking who’s near…' });
    expect(nearbyTab()).toHaveAttribute('aria-pressed', 'true');
    expect(listed()).toEqual([]);
    expect(screen.getByText('Checking who’s near…')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Friends nearby' })).toBeInTheDocument();
  });

  it('drops the tab once nothing can match, and shows all chats again', () => {
    const update = show();
    fireEvent.click(nearbyTab()!);
    update({ status: 'off', nearby: [], canMatch: false });
    expect(nearbyTab()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
    expect(listed()).toEqual([DAN_KEY, MARIA_KEY]);
  });
});
