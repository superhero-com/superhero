import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { CONFIG } from '@/config';
import { ChatSidebar } from '@/features/chat/components/ChatSidebar';
import { clearChatStore, setChatStore } from '@/features/chat/storage/chat-store';
import { createInMemoryKeyValueStore } from '@/features/chat/storage/kv-store';

import { ProfileNearbyButton, ProfileNearbyCard } from '../components/profile-nearby';
import { NearbyProvider } from '../NearbyProvider';
import NearbyView from '../NearbyView';
import { NEARBY_STORE_PREFIX } from '../store';
import { ALICE } from './helpers';

const mocks = vi.hoisted(() => ({ start: vi.fn() }));

vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: ALICE.address }) }));
vi.mock('@/features/chat/hooks/useRoomSession', () => ({
  useRoomSession: () => ({
    isUnlocked: true, pubkey: ALICE.keys.pubkey, canUnlock: true, isUnlocking: false, error: null,
  }),
}));
vi.mock('@/features/chat/hooks/useChatList', () => ({
  useChatList: () => ({
    tab: 'all',
    nearbyTab: false,
    rows: [],
    counts: {
      all: 0, dms: 0, communities: 0, nearby: 0,
    },
    roomsLoading: false,
  }),
}));
vi.mock('@/features/chat/components/EditProfileDialog', () => ({ EditProfileDialog: () => null }));
vi.mock('../start', () => ({ startNearby: mocks.start }));

const saved = { ...CONFIG };

function renderIn(children: ReactNode) {
  render(
    <Provider store={createStore()}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    </Provider>,
  );
}

beforeEach(async () => {
  // A network with contracts pinned, on a deployment that names no relay.
  Object.assign(CONFIG, { SOCIAL_GRAPH_CONTRACT_ADDRESS: 'ct_social', NEARBY_RELAY_URL: undefined });
  const store = createInMemoryKeyValueStore();
  // An account that used it here before, which would start it unasked.
  await store.setItem(`${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`, 'sealed');
  setChatStore(store, ALICE.keys.pubkey);
});

afterEach(() => {
  Object.assign(CONFIG, saved);
  clearChatStore();
});

describe('Friends nearby without a relay', () => {
  it('links to nothing from the profile', () => {
    renderIn((
      <NearbyProvider>
        <ProfileNearbyButton className="" />
        <ProfileNearbyCard />
      </NearbyProvider>
    ));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('links to nothing from the chat list', () => {
    renderIn(<NearbyProvider><ChatSidebar isInbox onStartChat={() => {}} /></NearbyProvider>);
    expect(screen.getByRole('complementary', { name: 'Chat list' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Friends nearby/ })).not.toBeInTheDocument();
  });

  it('says it is not available, and runs nothing', async () => {
    renderIn(<NearbyProvider><NearbyView /></NearbyProvider>);
    await act(async () => undefined);
    expect(screen.getByText('Friends nearby isn’t available on this site.')).toBeInTheDocument();
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
