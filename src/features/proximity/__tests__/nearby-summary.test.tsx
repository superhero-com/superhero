import {
  act, render, renderHook, screen, waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { ChatNearbyEmpty, ChatNearbyRow } from '../components/chat-nearby';
import { ProfileNearbyButton, ProfileNearbyCard } from '../components/profile-nearby';
import * as device from '../device';
import { INITIAL_STATE } from '../engine';
import {
  NearbySummaryProvider, type NearbySummaryProviderProps, useNearbySummary,
} from '../nearby-summary';
import { BERLIN, NOW } from '../protocol/__tests__/fixtures';
import type { NearbySnapshot } from '../service';
import { nearbyNow } from '../view';
import {
  ALICE, BOB, CAROL, type Person, verified,
} from './helpers';

vi.mock('../device', () => ({ getLocationAccess: vi.fn() }));

/** Sharing a neighborhood with friends who all sent a card from Berlin. */
function snapshot(friends: [Person, string | null][], enabled = true): NearbySnapshot {
  return {
    syncedAt: NOW,
    pending: 0,
    friends: Object.fromEntries(
      friends.map(([who, name]) => [who.address, { ...verified(who), name }]),
    ),
    state: {
      ...INITIAL_STATE,
      settings: {
        v: 1, seq: 1, enabled, default_level: 'neighborhood', levels: {},
      },
      cards: Object.fromEntries(friends.map(([who]) => [who.keys.pubkey, {
        ...BERLIN, v: 1 as const, seq: 1, valid_until: NOW + 3600,
      }])),
    },
  };
}

type Props = Omit<NearbySummaryProviderProps, 'children'>;
let props: Props;

const Wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter>
    <NearbySummaryProvider {...props}>{children}</NearbySummaryProvider>
  </MemoryRouter>
);

async function summaryOf(overrides: Partial<Props> = {}) {
  props = { ...props, ...overrides };
  const { result } = renderHook(useNearbySummary, { wrapper: Wrapper });
  await act(async () => undefined);
  return result.current;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW * 1000 });
  props = {
    available: true,
    locked: false,
    unused: false,
    snapshot: snapshot([[BOB, 'bob.chain']]),
    foregroundArea: { area: BERLIN, at: NOW },
    fixChecked: true,
    nearbyNow,
  };
  vi.mocked(device.getLocationAccess).mockResolvedValue('granted');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useNearbySummary', () => {
  it('names who is near, and counts the others', async () => {
    expect(await summaryOf()).toMatchObject({
      status: 'nearby', text: 'bob.chain is in your neighborhood', canMatch: true, showInChat: true,
    });
    const two = await summaryOf({ snapshot: snapshot([[BOB, 'bob.chain'], [CAROL, 'carol.chain']]) });
    expect(two.text).toBe('bob.chain and 1 other nearby');
    const three = await summaryOf({
      snapshot: snapshot([[BOB, 'bob.chain'], [CAROL, 'carol.chain'], [ALICE, 'alice.chain']]),
    });
    expect(three.text).toBe('alice.chain and 2 others nearby');
    expect(three.nearby).toHaveLength(3);
  });

  it.each<[string, Partial<Props>, object]>([
    ['chat is locked', { locked: true }, { status: 'locked', canMatch: false, showInChat: true }],
    ['this device never used it', { unused: true, snapshot: null }, { status: 'off', canMatch: false, showInChat: true }],
    ['nothing is read yet', { snapshot: null }, { status: 'loading', canMatch: false, showInChat: false }],
    ['this device is paused', { snapshot: { ...snapshot([]), suspended: true } }, { status: 'paused', canMatch: false, showInChat: true }],
    ['sharing is off', { snapshot: snapshot([[BOB, null]], false) }, { status: 'off', canMatch: false, showInChat: true }],
    ['the area is still being found', { foregroundArea: null, fixChecked: false }, { status: 'checking', canMatch: true, showInChat: false }],
    ['no area was found', { foregroundArea: null }, { status: 'unknown', canMatch: true, showInChat: true }],
    ['nobody is near', { snapshot: snapshot([]) }, { status: 'none', canMatch: true, showInChat: false }],
  ])('says so while %s', async (_name, overrides, expected) => {
    expect(await summaryOf(overrides)).toMatchObject({ ...expected, nearby: [] });
  });

  it('reads the permission only while sharing, and again on a return to the tab', async () => {
    await summaryOf({ snapshot: snapshot([], false) });
    expect(device.getLocationAccess).not.toHaveBeenCalled();

    vi.mocked(device.getLocationAccess).mockResolvedValue('denied');
    props = { ...props, snapshot: snapshot([[BOB, null]]) };
    const { result } = renderHook(useNearbySummary, { wrapper: Wrapper });
    await waitFor(() => expect(result.current).toMatchObject({ status: 'location', nearby: [] }));

    vi.mocked(device.getLocationAccess).mockResolvedValue('granted');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(result.current.status).toBe('nearby'));
  });

  it('needs its provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(useNearbySummary)).toThrow('within NearbyProvider');
  });
});

describe('entry points', () => {
  async function show(children: ReactNode, overrides: Partial<Props> = {}) {
    props = { ...props, ...overrides };
    render(children, { wrapper: Wrapper });
    await act(async () => undefined);
  }

  it('links to the page from the own profile, counting who is near', async () => {
    await show((
      <>
        <ProfileNearbyButton className="" />
        <ProfileNearbyCard />
      </>
    ));
    expect(screen.getByRole('link', { name: 'Friends nearby, 1 near you now' }))
      .toHaveAttribute('href', '/chat/nearby');
    const card = screen.getByTestId('profile-nearby-card');
    expect(card).toHaveAttribute('href', '/chat/nearby');
    expect(card).toHaveTextContent('bob.chain is in your neighborhood');
  });

  it('shows nothing on the profile where friends nearby is unavailable', async () => {
    await show(
      (
        <>
          <ProfileNearbyButton className="" />
          <ProfileNearbyCard />
          <ChatNearbyRow />
        </>
      ), { available: false },
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('pins a row above the chats only while there is something to say', async () => {
    await show(<ChatNearbyRow />);
    expect(screen.getByRole('link', { name: /bob\.chain is in your neighborhood/ }))
      .toHaveAttribute('href', '/chat/nearby');
  });

  it('leaves an empty Nearby tab to say why it is empty', async () => {
    const both = (
      <>
        <ChatNearbyRow />
        <ChatNearbyEmpty />
      </>
    );
    await show(both, { snapshot: snapshot([]) });
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Open Friends nearby' })).toBeInTheDocument();
    expect(screen.getByText('No friends nearby right now')).toBeInTheDocument();
  });
});
