import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { clearChatStore, setChatStore } from '@/features/chat/storage/chat-store';
import { createInMemoryKeyValueStore } from '@/features/chat/storage/kv-store';
import { nostrLinkStatusAtom } from '@/features/nostr-link/state';

import * as device from '../device';
import type { Access } from '../device';
import type { Fix } from '../area';
import { INITIAL_STATE } from '../engine';
import FriendLevelsView from '../FriendLevelsView';
import { NearbyProvider } from '../NearbyProvider';
import NearbyView from '../NearbyView';
import type { CardPayload, Level } from '../protocol';
import { BERLIN, BERLIN_FAR, NOW } from '../protocol/__tests__/fixtures';
import { NearbyRunner, type RunnerDeps, type TickReason } from '../runner';
import type { NearbySnapshot, SyncOptions } from '../service';
import {
  applyEdit, type Edit, SettingsTooLarge,
} from '../settings';
import type { NearbyStart } from '../start';
import { NEARBY_STORE_PREFIX } from '../store';
import { currentSettings } from '../view';
import {
  ALICE, BOB, CAROL, type Person, verified,
} from './helpers';

const mocks = vi.hoisted(() => ({
  account: null as string | null,
  session: {} as Record<string, unknown>,
  keys: null as { publicKey: string } | null,
  linked: null as string | null,
  start: (() => undefined) as (args: unknown) => unknown,
}));

vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: mocks.account }) }));
vi.mock('@/features/chat/hooks/useRoomSession', () => ({ useRoomSession: () => mocks.session }));
vi.mock('@/features/chat/session/room-session', async (original) => ({
  ...(await original<object>()),
  roomKeySession: { get keys() { return mocks.keys; } },
}));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect wallet</button>,
}));
vi.mock('../config', () => ({ isNearbyConfigured: () => true }));
vi.mock('../device', () => ({
  getLocationAccess: vi.fn(),
  requestLocationAccess: vi.fn(),
  getNotificationAccess: vi.fn(),
  requestNotificationAccess: vi.fn(),
  isLocationUnavailable: vi.fn(() => false),
  subscribeLocationUnavailable: () => () => {},
}));
vi.mock('../social-graph', () => ({
  nodeContracts: () => ({}),
  createChainReader: () => ({ nostrLink: async () => mocks.linked }),
}));
vi.mock('../start', () => ({ startNearby: (args: unknown) => mocks.start(args) }));

/**
 * One account's engine as `startNearby` gives it: the real runner, deciding when to read the
 * inbox and when to report, over a service that keeps its snapshot in memory.
 */
interface Engine {
  args: NearbyStart;
  snapshot: NearbySnapshot;
  ticks: TickReason[];
  syncs: SyncOptions[];
  changes: Edit[];
  /** Holds each save until it resolves. */
  hold: Promise<void>;
  /** Holds each inbox read until it resolves. */
  syncHold: Promise<void>;
  failure: Error | null;
  stopped: boolean;
}

let engines: Engine[];
/** Fails every inbox read, as with the relay down. */
let relayDown: boolean;
/** Where the browser says we are: Berlin, unless a test moves it. */
let fix: Fix | null;

function startEngine(args: NearbyStart, snapshot: NearbySnapshot) {
  const engine: Engine = {
    args,
    snapshot,
    ticks: [],
    syncs: [],
    changes: [],
    hold: Promise.resolve(),
    syncHold: Promise.resolve(),
    failure: null,
    stopped: false,
  };
  engines.push(engine);
  const service = {
    sync: async (options: SyncOptions = {}) => {
      engine.syncs.push(options);
      await engine.syncHold;
      if (relayDown) throw new Error('relay down');
      engine.snapshot = { ...engine.snapshot, syncedAt: Math.floor(Date.now() / 1000) };
    },
    reportArea: async () => [],
    updateSettings: async (change: Edit) => {
      engine.changes.push(change);
      await engine.hold;
      if (engine.failure) throw engine.failure;
      const settings = applyEdit(currentSettings(engine.snapshot), change.operation);
      engine.snapshot = {
        ...engine.snapshot,
        state: { ...engine.snapshot.state, settings: { ...settings, v: 1, seq: change.at } },
      };
    },
    snapshot: async () => engine.snapshot,
  };
  const runner = new NearbyRunner({
    service: service as unknown as RunnerDeps['service'],
    currentFix: async () => fix,
    onSnapshot(...report) {
      if (args.isCurrent()) args.onSnapshot(...report);
    },
  });
  const tick = runner.tick.bind(runner);
  runner.tick = (reason) => {
    engine.ticks.push(reason);
    return tick(reason);
  };
  void runner.tick('foreground');
  return {
    service,
    runner,
    stop: () => {
      engine.stopped = true;
      runner.stop();
    },
  };
}

const card = (area: typeof BERLIN): CardPayload => ({
  ...area, v: 1, seq: NOW * 1000, valid_until: NOW + 3600,
});

/**
 * Alice's friends: Bob, with a card from across her city. He has a level of his
 * own, so the page names him even while sharing is off.
 */
function snapshotOf(
  friend: Person,
  {
    enabled = false,
    syncedAt = NOW as number | null,
    levels = { [friend.address]: 'city' } as Record<string, Level>,
  } = {},
): NearbySnapshot {
  return {
    syncedAt,
    pending: 0,
    friends: { [friend.address]: { ...verified(friend), name: `${friend === BOB ? 'bob' : 'carol'}.chain` } },
    state: {
      ...INITIAL_STATE,
      settings: {
        v: 1, seq: NOW * 1000, enabled, default_level: 'city', levels,
      },
      own: {
        area: BERLIN, at: NOW, seq: NOW * 1000, refreshedAt: NOW,
      },
      cards: { [friend.keys.pubkey]: card(BERLIN_FAR) },
    },
  };
}

let snapshots: Map<string, NearbySnapshot>;

function signIn(who: Person, { bound = true, store = createInMemoryKeyValueStore() } = {}) {
  mocks.account = who.address;
  mocks.keys = { publicKey: who.keys.pubkey };
  mocks.session = {
    isUnlocked: true,
    pubkey: who.keys.pubkey,
    canUnlock: true,
    isUnlocking: false,
    unlock: vi.fn(),
    error: null,
  };
  if (bound) setChatStore(store, who.keys.pubkey);
  else clearChatStore();
}

function renderPage(Page: () => ReactNode = NearbyView) {
  const jotai = createStore();
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = () => (
    <Provider store={jotai}>
      <QueryClientProvider client={queries}>
        <MemoryRouter>
          <NearbyProvider><Page /></NearbyProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </Provider>
  );
  const view = render(ui());
  return { jotai, rerender: () => view.rerender(ui()) };
}

const toggle = () => screen.getByRole('switch');
/** Off limits for now: `aria-disabled` rather than `disabled`, which would drop the focus. */
const offLimits = (element: HTMLElement) => {
  expect(element).toBeEnabled();
  return expect(element.getAttribute('aria-disabled'));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW * 1000);
  engines = [];
  relayDown = false;
  fix = { lat: 52.5219, lng: 13.4132, accuracyM: 10 };
  mocks.account = null;
  mocks.keys = null;
  mocks.session = { isUnlocked: false, pubkey: null };
  snapshots = new Map([
    [ALICE.address, snapshotOf(BOB)],
    [BOB.address, snapshotOf(CAROL)],
  ]);
  mocks.start = (args) => {
    const start = args as NearbyStart;
    return startEngine(start, snapshots.get(start.address)!);
  };
  mocks.linked = ALICE.keys.pubkey;
  vi.mocked(device.getLocationAccess).mockResolvedValue('granted');
  vi.mocked(device.requestLocationAccess).mockResolvedValue('granted');
  vi.mocked(device.getNotificationAccess).mockReturnValue('granted');
  vi.mocked(device.requestNotificationAccess).mockResolvedValue('granted');
  vi.mocked(device.isLocationUnavailable).mockReturnValue(false);
});

afterEach(() => {
  clearChatStore();
});

describe('Friends nearby page', () => {
  it('asks to connect an account, then to unlock chat, and starts nothing before', async () => {
    const { rerender } = renderPage();
    expect(screen.getByText(/Connect an account to start/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect wallet' })).toBeInTheDocument();

    signIn(ALICE, { bound: false });
    mocks.session = { ...mocks.session, isUnlocked: false, pubkey: null };
    rerender();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock chat' }));
    expect(mocks.session.unlock).toHaveBeenCalledOnce();
    expect(engines).toHaveLength(0);
  });

  it('starts once its page opens, as soon as chat has bound its store to that key', async () => {
    signIn(ALICE, { bound: false });
    renderPage();
    await act(async () => undefined);
    expect(engines).toHaveLength(0);

    act(() => setChatStore(createInMemoryKeyValueStore(), BOB.keys.pubkey));
    await act(async () => undefined);
    expect(engines).toHaveLength(0);

    act(() => setChatStore(createInMemoryKeyValueStore(), ALICE.keys.pubkey));
    expect(await screen.findByText('bob.chain')).toBeInTheDocument();
    expect(engines.map(({ args }) => [args.address, args.pubkey]))
      .toEqual([[ALICE.address, ALICE.keys.pubkey]]);
  });

  it('runs unasked only for an account that used it on this device', async () => {
    signIn(ALICE);
    const { rerender } = renderPage(() => <p>Elsewhere</p>);
    await act(async () => undefined);
    expect(engines).toHaveLength(0);

    const store = createInMemoryKeyValueStore();
    await store.setItem(`${NEARBY_STORE_PREFIX}${BOB.keys.pubkey}`, 'sealed');
    act(() => signIn(BOB, { store }));
    rerender();
    await waitFor(() => expect(engines).toHaveLength(1));
    expect(engines[0].args.address).toBe(BOB.address);
  });

  it('starts in a tab open before the account first used it, once that tab shows again', async () => {
    const store = createInMemoryKeyValueStore();
    signIn(ALICE, { store });
    renderPage(() => <p>Elsewhere</p>);
    await act(async () => undefined);
    expect(engines).toHaveLength(0);

    // Its page opened in another tab, which stored the account's state.
    await store.setItem(`${NEARBY_STORE_PREFIX}${ALICE.keys.pubkey}`, 'sealed');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(engines).toHaveLength(1));
  });

  it('stops the old account on a switch, and never shows what it reports afterwards', async () => {
    signIn(ALICE);
    const { rerender } = renderPage();
    expect(await screen.findByText('bob.chain')).toBeInTheDocument();

    act(() => signIn(BOB));
    rerender();
    expect(await screen.findByText('carol.chain')).toBeInTheDocument();
    expect(engines[0].stopped).toBe(true);

    act(() => engines[0].args.onSnapshot(snapshotOf(BOB), true, null, false));
    expect(screen.queryByText('bob.chain')).not.toBeInTheDocument();
    expect(screen.getByText('carol.chain')).toBeInTheDocument();
  });

  it('says so when friends nearby fails to start', async () => {
    signIn(ALICE);
    mocks.start = () => {
      throw new Error('chunk failed');
    };
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load Friends nearby');
  });

  it('reads the settings when its page first opens, though this device holds none yet', async () => {
    signIn(ALICE);
    const fresh = snapshotOf(BOB, { syncedAt: null });
    snapshots.set(ALICE.address, { ...fresh, state: { ...fresh.state, settings: null } });
    renderPage();
    await waitFor(() => offLimits(toggle()).toBe('false'));
    expect(engines[0].syncs).toEqual([{ manual: true }]);
  });

  it('changes nothing while the settings other devices made cannot be read', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { syncedAt: null }));
    relayDown = true;
    renderPage();
    expect(await screen.findByText(/Can't load your settings/)).toBeInTheDocument();
    offLimits(toggle()).toBe('true');
    const country = screen.getByRole('radio', { name: /Country/ });
    offLimits(country).toBe('true');

    fireEvent.click(toggle());
    fireEvent.click(country);
    await act(async () => undefined);
    expect(engines[0].changes).toEqual([]);
  });

  it('says nothing of settings it could not load while the first read still runs', async () => {
    signIn(ALICE);
    // Never used on this device: the read the page asks for is the first.
    const fresh = snapshotOf(BOB, { syncedAt: null });
    snapshots.set(ALICE.address, { ...fresh, state: { ...fresh.state, settings: null } });
    let read = () => {};
    mocks.start = (args) => {
      const running = startEngine(args as NearbyStart, snapshots.get(ALICE.address)!);
      engines[0].syncHold = new Promise((resolve) => {
        read = resolve;
      });
      return running;
    };
    renderPage();
    expect(await screen.findByText('Loading your settings…')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Checking for updates…');
    expect(screen.queryByText(/Can't load your settings/)).not.toBeInTheDocument();

    relayDown = true;
    read();
    expect(await screen.findByText(/Can't load your settings/)).toBeInTheDocument();
  });

  it('asks for the location before sharing, and saves nothing when it is refused', async () => {
    signIn(ALICE);
    vi.mocked(device.getLocationAccess).mockResolvedValue('undetermined');
    vi.mocked(device.requestLocationAccess).mockResolvedValue('denied');
    renderPage();
    fireEvent.click(await screen.findByRole('switch', { name: 'Not sharing' }));

    expect(await screen.findByText(/Location is blocked for this site/)).toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    expect(engines[0].changes).toEqual([]);
  });

  it('drops a switch-on once the account changes during the location prompt', async () => {
    signIn(ALICE);
    vi.mocked(device.getLocationAccess).mockResolvedValue('undetermined');
    let answer: (access: Access) => void = () => {};
    vi.mocked(device.requestLocationAccess).mockReturnValueOnce(new Promise((resolve) => {
      answer = resolve;
    }));
    const { rerender } = renderPage();
    fireEvent.click(await screen.findByRole('switch', { name: 'Not sharing' }));
    await waitFor(() => expect(device.requestLocationAccess).toHaveBeenCalled());

    act(() => signIn(BOB));
    rerender();
    await screen.findByText('carol.chain');
    await act(async () => answer('granted'));
    expect(engines.flatMap(({ changes }) => changes)).toEqual([]);
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
  });

  it('keeps switching off at hand while a level change saves', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true }));
    renderPage();
    await waitFor(() => expect(toggle()).toHaveAttribute('aria-checked', 'true'));
    let saved = () => {};
    engines[0].hold = new Promise((resolve) => {
      saved = resolve;
    });

    fireEvent.click(screen.getByRole('radio', { name: /Country/ }));
    await waitFor(() => offLimits(screen.getByRole('radio', { name: /City/ })).toBe('true'));
    offLimits(toggle()).toBe('false');
    fireEvent.click(toggle());
    await waitFor(() => expect(engines[0].changes).toHaveLength(2));
    expect(engines[0].changes[1].operation).toEqual({ type: 'sharing', enabled: false });

    saved();
    await waitFor(() => expect(toggle()).toHaveAttribute('aria-checked', 'false'));
  });

  it('keeps the focus on a control while its change saves, and takes no other meanwhile', async () => {
    signIn(ALICE);
    renderPage();
    await screen.findByText('bob.chain');
    let saved = () => {};
    engines[0].hold = new Promise((resolve) => {
      saved = resolve;
    });
    const country = screen.getByRole('radio', { name: /Country/ });
    country.focus();
    fireEvent.click(country);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saving…'));
    expect(country).toHaveFocus();
    offLimits(country).toBe('true');

    fireEvent.click(screen.getByRole('radio', { name: /Neighborhood/ }));
    fireEvent.click(toggle());
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    refresh.focus();
    fireEvent.click(refresh);
    await waitFor(() => offLimits(refresh).toBe('true'));
    expect(refresh).toHaveFocus();
    saved();
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
    expect(engines[0].changes.map(({ operation }) => operation)).toEqual([
      { type: 'default', level: 'country' },
    ]);
  });

  it("shows nothing of the old account's failed save once the account changed", async () => {
    signIn(ALICE);
    const { rerender } = renderPage();
    await screen.findByText('bob.chain');
    let saved = () => {};
    engines[0].hold = new Promise((resolve) => {
      saved = resolve;
    });
    engines[0].failure = new Error('relay down');
    fireEvent.click(screen.getByRole('radio', { name: /Country/ }));

    act(() => signIn(BOB));
    rerender();
    await screen.findByText('carol.chain');
    await act(async () => saved());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('shows a change while it saves, then the stored settings, and runs a round for it', async () => {
    signIn(ALICE);
    renderPage();
    await screen.findByText('bob.chain');
    let saved = () => {};
    engines[0].hold = new Promise((resolve) => {
      saved = resolve;
    });

    fireEvent.click(toggle());
    await waitFor(() => expect(toggle()).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByRole('status')).toHaveTextContent('Saving…');
    expect(engines[0].changes).toEqual([{
      operation: { type: 'sharing', enabled: true },
      at: NOW * 1000,
      after: NOW * 1000,
      observed: false,
    }]);

    saved();
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
    expect(toggle()).toHaveAttribute('aria-checked', 'true');
    expect(engines[0].ticks).toContain('manual');
  });

  it('shows a failed save, and how to get out of settings too large to send', async () => {
    signIn(ALICE);
    renderPage();
    await screen.findByText('bob.chain');
    engines[0].failure = new Error('relay down');
    fireEvent.click(screen.getByRole('radio', { name: /Country/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't update Friends nearby");
    expect(screen.getByRole('radio', { name: /City/ })).toBeChecked();

    engines[0].failure = new SettingsTooLarge();
    fireEvent.click(screen.getByRole('radio', { name: /Neighborhood/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reset some friends to the default');
  });

  it('lists the friends nearby now while sharing, each with a way to message them', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true }));
    renderPage();
    const section = await screen.findByRole('region', { name: 'Nearby now' });
    expect(within(section).getByText('In your city')).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: 'bob.chain' }))
      .toHaveAttribute('href', `/users/${BOB.address}`);
    expect(within(section).getByRole('link', { name: 'Message bob.chain' }))
      .toHaveAttribute('href', `/chat/dm/${BOB.keys.pubkey}`);
    expect(screen.getByRole('switch', { name: 'Sharing your city' }))
      .toHaveAccessibleDescription('1 friend can get it');
  });

  it('says nobody is near only once it knows where we are, and who can see us', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true, levels: {} }));
    let read = () => {};
    mocks.start = (args) => {
      const running = startEngine(args as NearbyStart, snapshots.get(ALICE.address)!);
      engines[0].syncHold = new Promise((resolve) => {
        read = resolve;
      });
      return running;
    };
    fix = { lat: 48.8566, lng: 2.3522, accuracyM: 10 };
    renderPage();
    expect(await screen.findByText('Checking who’s near…')).toBeInTheDocument();
    read();
    expect(await screen.findByText('No friends nearby right now')).toBeInTheDocument();
    expect(screen.getByText(/You’ll get an alert/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '1 mutual follow' }))
      .toHaveAttribute('href', '/chat/nearby/friends');
  });

  it('can’t tell who is near without an area, and promises no alert it can’t give', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true }));
    fix = null;
    renderPage();
    expect(await screen.findByText('Can’t tell who’s near right now')).toBeInTheDocument();
    expect(screen.queryByText(/You’ll get an alert/)).not.toBeInTheDocument();
  });

  it('says a phone may still share while this browser has no location to give', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true }));
    vi.mocked(device.getLocationAccess).mockResolvedValue('denied');
    renderPage();
    expect(await screen.findByRole('switch', { name: 'Not sharing from this device' }))
      .toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('region', { name: 'Nearby now' })).not.toBeInTheDocument();
  });

  it('explains how it works in a dialog', async () => {
    signIn(ALICE);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'How Friends nearby works' }));
    const dialog = await screen.findByRole('dialog', { name: 'How Friends nearby works' });
    expect(dialog).toHaveTextContent('Your exact location never leaves this device.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('while sharing, offers to link the chat key and to allow notifications', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true }));
    mocks.linked = BOB.keys.pubkey;
    vi.mocked(device.getNotificationAccess).mockReturnValue('undetermined');
    const { jotai } = renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Link chat key' }));
    expect(jotai.get(nostrLinkStatusAtom)).toBe('prompt');

    fireEvent.click(screen.getByRole('button', { name: 'Allow notifications' }));
    await waitFor(() => {
      expect(screen.queryByText(/Notifications are off/)).not.toBeInTheDocument();
    });
    expect(device.requestNotificationAccess).toHaveBeenCalledOnce();
  });

  it('tells how to get notifications where this browser cannot show them', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true }));
    vi.mocked(device.getNotificationAccess).mockReturnValue('unsupported');
    renderPage();
    expect(await screen.findByText(/add Superhero to the Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow notifications' })).not.toBeInTheDocument();
  });

  it('explains a pause on this device, and offers to switch off on every device', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, { ...snapshotOf(BOB), suspended: true });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off for all devices' }));
    await waitFor(() => expect(engines[0].changes.map(({ operation }) => operation))
      .toEqual([{ type: 'sharing', enabled: false }]));
  });

  it('tells when the server is out of reach, or a pending update is damaged', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, { ...snapshotOf(BOB), outboxError: 'corrupt' });
    relayDown = true;
    renderPage();
    expect(await screen.findByText(/Can't reach the Friends nearby server/)).toBeInTheDocument();
    expect(screen.getByText(/Some pending updates are damaged/)).toBeInTheDocument();
  });

  it('says when the device has no location to give, and tries again on a tap', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { enabled: true }));
    vi.mocked(device.isLocationUnavailable).mockReturnValue(true);
    renderPage();
    await waitFor(() => expect(engines[0]?.ticks).toContain('manual'));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(engines[0].ticks.filter((reason) => reason === 'manual')).toHaveLength(2);
    });
  });
});

describe('Different for some friends page', () => {
  /** Opens a friend's picker and returns it. */
  const openPicker = async (name = /bob\.chain/) => {
    fireEvent.click(await screen.findByRole('button', { name }));
    return screen.findByRole('dialog', { name: 'bob.chain' });
  };

  it('gives one friend a level of their own, and puts them back on the default', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { levels: {} }));
    renderPage(FriendLevelsView);
    const same = await screen.findByRole('region', { name: 'Same as everyone' });
    expect(within(same).getByRole('button')).toHaveTextContent(/bob\.chain.*sees City$/);

    let picker = await openPicker();
    expect(within(picker).getByRole('button', { name: /Same as everyone.*default: City/ }))
      .toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(picker).getByRole('button', { name: /^Country/ }));
    const changed = await screen.findByRole('region', { name: 'Changed' });
    expect(within(changed).getByRole('button')).toHaveTextContent(/sees Country$/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());

    picker = await openPicker();
    expect(within(picker).getByRole('button', { name: /^Country/ }))
      .toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(picker).getByRole('button', { name: /^Same as everyone/ }));
    await screen.findByRole('region', { name: 'Same as everyone' });
    await waitFor(() => expect(engines[0].changes.map(({ operation }) => operation)).toEqual([
      { type: 'friend', address: BOB.address, level: 'country' },
      { type: 'friend', address: BOB.address, level: null },
    ]));
  });

  it('finds a friend by name or address', async () => {
    signIn(ALICE);
    renderPage(FriendLevelsView);
    await screen.findByText('bob.chain');
    const search = (value: string) => {
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search friends' }), { target: { value } });
    };
    search('nobody');
    expect(screen.getByText('No friends match your search.')).toBeInTheDocument();
    search(BOB.address.slice(0, 12));
    expect(screen.getByText('bob.chain')).toBeInTheDocument();
  });

  it('reads the settings when a link opened it, and asks for no permission', async () => {
    signIn(ALICE);
    renderPage(FriendLevelsView);
    await screen.findByText('bob.chain');
    await waitFor(() => expect(engines[0].syncs).toEqual([{ manual: true }]));
    expect(device.getNotificationAccess).not.toHaveBeenCalled();
    expect(device.requestLocationAccess).not.toHaveBeenCalled();
  });

  it('reads nothing again when the main page opened it', async () => {
    signIn(ALICE);
    renderPage(() => (
      <Routes>
        <Route path="/" element={<NearbyView />} />
        <Route path="/chat/nearby/friends" element={<FriendLevelsView />} />
      </Routes>
    ));
    const link = await screen.findByRole('link', { name: /Different for some friends/ });
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
    fireEvent.click(link);
    expect(await screen.findByRole('searchbox', { name: 'Search friends' })).toBeInTheDocument();
    await act(async () => undefined);
    expect(engines[0].syncs).toHaveLength(1);
  });

  it('changes nothing while the settings other devices made cannot be read', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, snapshotOf(BOB, { syncedAt: null }));
    relayDown = true;
    renderPage(FriendLevelsView);
    expect(await screen.findByText(/Can't load your settings/)).toBeInTheDocument();
    const picker = await openPicker();
    const country = within(picker).getByRole('button', { name: /^Country/ });
    expect(country).toBeDisabled();
    fireEvent.click(country);
    await act(async () => undefined);
    expect(engines[0].changes).toEqual([]);
  });

  it('sends a paused device to the main page to resume', async () => {
    signIn(ALICE);
    snapshots.set(ALICE.address, { ...snapshotOf(BOB), suspended: true });
    renderPage(FriendLevelsView);
    await screen.findByText(/Turn sharing on again on the Friends nearby page/);
    expect(screen.queryByRole('button', { name: 'Turn off for all devices' }))
      .not.toBeInTheDocument();
  });

  it('closes the picker of a friend who is gone', async () => {
    signIn(ALICE);
    renderPage(FriendLevelsView);
    await openPicker();
    const { args, snapshot } = engines[0];
    act(() => args.onSnapshot({ ...snapshot, friends: {} }, true, null, false));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    act(() => args.onSnapshot(snapshot, true, null, false));
    expect(await screen.findByText('bob.chain')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
