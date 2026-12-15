import { hexToBytes } from '@noble/hashes/utils.js';
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { CONFIG } from '@/config';
import { roomKeySession } from '@/features/chat/session/room-session';
import { clearChatStore, setChatStore } from '@/features/chat/storage/chat-store';
import { createInMemoryKeyValueStore } from '@/features/chat/storage/kv-store';

import * as device from '../device';
import { NearbyProvider } from '../NearbyProvider';
import FriendLevelsView from '../FriendLevelsView';
import NearbyView from '../NearbyView';
import { alice, BERLIN_FAR } from '../protocol/__tests__/fixtures';
import type { Inbox } from '../relay';
import { nearbySocialAction } from '../revocations';
import { NearbyService } from '../service';
import {
  ALICE, BOB, MemoryRelay, memoryStore, open, recipientOf, verified,
} from './helpers';

const relay = new MemoryRelay();

const mocks = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));

vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: ALICE.address }) }));
vi.mock('@/features/chat/hooks/useRoomSession', () => ({ useRoomSession: () => mocks.session }));
vi.mock('../device', () => ({
  getLocationAccess: async () => 'granted',
  requestLocationAccess: async () => 'granted',
  getNotificationAccess: () => 'granted',
  requestNotificationAccess: async () => 'granted',
  getLocationPrecision: async () => 'neighborhood',
  isLocationUnavailable: () => false,
  subscribeLocationUnavailable: () => () => {},
  currentFix: async () => ({ lat: 52.5219, lng: 13.4132, accuracyM: 10 }),
  showNearbyNotice: vi.fn(),
}));

vi.mock('../relay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../relay')>()),
  NearbyRelay: class {
    private readonly inbox: Inbox;

    constructor(_url: string, keys: { pubkey: string }) {
      this.inbox = relay.inboxFor(keys.pubkey);
    }

    publish(...args: Parameters<Inbox['publish']>) {
      return this.inbox.publish(...args);
    }

    fetch(since?: number) {
      return this.inbox.fetch(since);
    }

    close() {
      this.inbox.close();
    }

    disconnect() {
      this.inbox.disconnect();
    }
  },
}));

const linked: Record<string, string> = {
  [ALICE.address]: ALICE.keys.pubkey,
  [BOB.address]: BOB.keys.pubkey,
};

vi.mock('../social-graph', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../social-graph')>()),
  listMutualFollows: async () => ({
    items: [{ address: BOB.address, publicName: 'bob.chain', nostrPubkey: BOB.keys.pubkey }],
    nextCursor: null,
  }),
  nodeContracts: () => async ({ address }: { address: string }) => ({
    ct_social: {
      // The chain still shows the follow after an unfollow: only this device knows of it yet.
      get_relationship: async () => ({
        decodedResult: {
          a_follows_b: true, b_follows_a: true, a_blocked_b: false, b_blocked_a: false,
        },
      }),
      get_lifecycle: async () => ({ decodedResult: [undefined, 0n, false, false] }),
    },
    ct_links: {
      get_link: async (account: string) => ({ decodedResult: linked[account] ?? null }),
    },
  })[address] ?? {},
}));

/** The level of each card Alice sent Bob. */
const toBob = async () => {
  const messages = await Promise.all(relay.wraps
    .filter((wrap) => recipientOf(wrap) === BOB.keys.pubkey)
    .map((wrap) => open(wrap, BOB.keys, Date.now() / 1000)));
  return messages.flatMap((message) => (
    message.type === 'card' && message.sender === ALICE.keys.pubkey ? [message.card.level] : []
  ));
};

function renderPage() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <Provider store={createStore()}>
      <QueryClientProvider client={queries}>
        <MemoryRouter initialEntries={['/chat/nearby']}>
          <NearbyProvider>
            <Routes>
              <Route path="/chat/nearby" element={<NearbyView />} />
              <Route path="/chat/nearby/friends" element={<FriendLevelsView />} />
            </Routes>
          </NearbyProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </Provider>,
  );
}

const saved = { ...CONFIG };

beforeEach(() => {
  Object.assign(CONFIG, {
    SOCIAL_GRAPH_CONTRACT_ADDRESS: 'ct_social',
    ADDRESS_LINK_CONTRACT_ADDRESS: 'ct_links',
    NEARBY_RELAY_URL: 'wss://nearby.example.com',
  });
  roomKeySession.unlock({
    privateKey: alice.secHex,
    publicKey: alice.pub,
    npub: npubEncode(alice.pub),
    nsec: nsecEncode(hexToBytes(alice.secHex)),
  });
  setChatStore(createInMemoryKeyValueStore(), alice.pub);
  mocks.session = {
    isUnlocked: true, pubkey: alice.pub, canUnlock: true, isUnlocking: false, error: null,
  };
});

afterEach(() => {
  Object.assign(CONFIG, saved);
  roomKeySession.lock();
  clearChatStore();
  localStorage.clear();
});

describe('Friends nearby, from the page to a friend', () => {
  it('shares as chosen, shows a match, and withdraws from an unfollowed friend', async () => {
    const bob = new NearbyService({
      keys: BOB.keys,
      inbox: relay.inboxFor(BOB.keys.pubkey),
      store: memoryStore(),
      loadFriends: async () => [{ ...verified(ALICE, Date.now()), name: 'alice.chain' }],
      notify: () => {},
    });
    await bob.updateSettings({ enabled: true, default_level: 'neighborhood', levels: {} });
    await bob.reportArea(BERLIN_FAR);

    renderPage();
    const share = await screen.findByRole('switch', { name: 'Not sharing' });
    await waitFor(() => expect(share).toHaveAttribute('aria-disabled', 'false'));
    fireEvent.click(share);
    await waitFor(async () => expect(await toBob()).toEqual(['country']));
    await waitFor(() => expect(device.showNearbyNotice).toHaveBeenCalledWith(
      'country',
      'bob.chain',
      expect.any(Function),
    ));

    const nearby = await screen.findByRole('region', { name: 'Nearby now' });
    expect(within(nearby).getByText('In your country')).toBeInTheDocument();
    expect(within(nearby).getByRole('link', { name: 'Message bob.chain' }))
      .toHaveAttribute('href', `/chat/dm/${BOB.keys.pubkey}`);

    fireEvent.click(screen.getByRole('link', { name: /Different for some friends/ }));
    const pick = async (option: RegExp) => {
      await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
      fireEvent.click(await screen.findByRole('button', { name: /bob\.chain/ }));
      fireEvent.click(await screen.findByRole('button', { name: option }));
    };
    await pick(/^City/);
    await waitFor(async () => expect((await toBob()).at(-1)).toBe('city'));
    await pick(/^Nothing/);
    await waitFor(async () => expect((await toBob()).at(-1)).toBe('off'));
    await pick(/^Same as everyone/);
    await waitFor(async () => expect((await toBob()).at(-1)).toBe('country'));

    nearbySocialAction(CONFIG.NETWORK, ALICE.address, BOB.address, 'unfollow')!();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText('bob.chain')).toBeNull());
    expect((await toBob()).at(-1)).toBe('off');
    bob.close();
  });
});
