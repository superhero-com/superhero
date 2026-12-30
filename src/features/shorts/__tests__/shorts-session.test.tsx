import { createHash } from 'node:crypto';
import { getDefaultStore } from 'jotai';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage, loadRouteCopy } from '@/i18n';
import { creatorSessionAtom, revokeCreatorSession, useSyncShortsWalletSession } from '../shorts-wallet-session';
import { useShorts } from '../use-shorts';
import { WalletActionPending } from '../use-shorts-wallet-transactions';
import { ShortsApiError } from '../api';
import ru from '../locales/ru.json';
import type { Short } from '../types';

const mocks = vi.hoisted(() => ({
  actor: 'ak_creator',
  showNsfw: false,
  navigate: vi.fn(),
  call: vi.fn(),
  request: vi.fn(),
  disconnect: vi.fn(),
  connect: vi.fn(),
  openModal: vi.fn(),
  sign: vi.fn(),
  network: 'ae_uat',
  signer: '',
  pathname: '/shorts/studio',
  search: '',
  followed: [] as string[],
  graphRevision: 0,
}));
vi.mock('../../profile-images/useViewerAccess', () => ({ useViewerAccess: () => ({ showNsfw: mocks.showNsfw }) }));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: mocks.actor,
    signMessage: mocks.sign,
    sdk: {
      address: mocks.signer || mocks.actor,
      getNodeInfo: async () => ({ nodeNetworkId: mocks.network }),
      getContext: () => ({}),
    },
  }),
}));
vi.mock('@/hooks/useModal', () => ({ useModal: () => ({ openModal: mocks.openModal }) }));
vi.mock('@/hooks/useWalletConnect', () => ({ useWalletConnect: () => ({ connectWallet: mocks.connect, connectWalletForAction: mocks.connect, disconnectWallet: mocks.disconnect }) }));
vi.mock('@/config', () => ({ API_BASE_URL: 'http://127.0.0.1:3334', CONFIG: { NETWORK: 'ae_uat' } }));
vi.mock('@aeternity/aepp-sdk', () => ({ Contract: { initialize: async () => ({ $call: mocks.call }) } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate, useLocation: () => ({ pathname: mocks.pathname, search: mocks.search }) }));
// Feed/session tests isolate release identity; the SDK suite verifies real hashes.
vi.mock('../shorts-release', () => ({
  verifyShortsRelease: async () => ({
    release: {
      schemaVersion: 2, network: 'ae_uat', contract: 'ct_test', likeFeeAetto: '0', treasuryBps: 2000,
    },
    policy: { likeFeeAetto: '0', treasuryBps: 2000 },
    freeLikes: true,
  }),
}));
vi.mock('../shorts-media', () => ({ shortsPlaybackProof: async () => 'signed-proof' }));
vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), request: mocks.request }));
vi.mock('../use-shorts-social', () => ({
  useShortsSocial: () => ({
    followed: mocks.followed, status: 'ready', retry: vi.fn(), contract: 'ct_social', revision: mocks.graphRevision,
  }),
}));
// These tests own feed/session reconciliation. Durable signing and recovery have
// their own real-journal/signature tests in shorts-wallet-transactions.test.tsx.
vi.mock('../use-shorts-wallet-transactions', () => ({
  WalletActionPending: class extends Error {},
  useShortsWalletTransactions: (options: {
    actor: string;
    onConfirmed: (action: unknown) => void;
  }) => ({
    run: async (
      _sdk: unknown,
      method: string,
      videoId: string | undefined,
      amount: string,
      _aci: unknown,
      _target: string,
      onSigned: () => void,
    ) => {
      await mocks.call(method, method === 'claim' ? [] : [videoId], amount !== '0' ? { amount } : {});
      onSigned();
      options.onConfirmed({
        address: options.actor, method, videoId, contract: _target,
      });
    },
  }),
}));

const dashboard = { shorts: [], pending: [], account: { address: 'ak_creator', available: '0.08' } };
const clip = {
  id: 'video',
  title: 'Creator clip',
  creator: 'ak_other',
  likes: 9,
  liked: false,
  mine: false,
  status: 'active',
  topic: 'Art',
  language: 'und',
  createdAt: 1,
} as Short;
const startLike = async (signIn = true) => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => (
    path.startsWith('?') ? [clip] : original(path, ...args)
  ));
  const hook = renderHook(useShorts);
  await waitFor(() => expect(hook.result.current.feed).toHaveLength(1));
  if (signIn) {
    await act(async () => { await hook.result.current.signIn(); });
    await waitFor(() => expect(hook.result.current.dashboard).toEqual(dashboard));
  }
  act(() => hook.result.current.setLike(clip));
  return hook;
};
const pagedFeed = () => {
  const original = mocks.request.getMockImplementation()!;
  const items = Array.from({ length: 40 }, (_, i) => ({ ...clip, id: `paged-${i}`, createdAt: 100 - i }));
  mocks.request.mockImplementation(async (path: string, body?: unknown, ...args: unknown[]) => {
    if (path === '/config') return { ...await original(path, body, ...args), catalogPaging: true };
    if (path.startsWith('/feed?')) {
      return path.includes('cursor=second')
        ? { items: items.slice(20), next: null } : { items: items.slice(0, 20), next: 'second' };
    }
    if (path === '/feed/state') return { items: items.filter((item) => (body as { ids: string[] }).ids.includes(item.id)).map((item) => ({ ...item, likes: 20 })) };
    return original(path, body, ...args);
  });
  return items;
};
afterEach(() => vi.unstubAllGlobals());
const uploadPolicy = {
  version: 1,
  transport: 'direct-s3-v1',
  format: 'original-file-v1',
  maxBytes: 100000000,
  partSize: 1048576,
  minDuration: 2,
  maxDuration: 60,
} as const;
const uploadedVideo = {
  transport: uploadPolicy.transport,
  source: {
    bytes: 5, sha256: createHash('sha256').update('video').digest('hex'), maxBytes: uploadPolicy.maxBytes, format: uploadPolicy.format,
  },
};

beforeEach(() => {
  mocks.showNsfw = false;
  mocks.pathname = '/shorts/studio'; mocks.search = '';
  mocks.followed = []; mocks.graphRevision = 0;
  getDefaultStore().set(creatorSessionAtom, undefined); sessionStorage.clear();
  vi.clearAllMocks(); localStorage.clear(); mocks.actor = 'ak_creator'; mocks.network = 'ae_uat'; mocks.signer = '';
  mocks.connect.mockResolvedValue(null);
  mocks.sign.mockResolvedValue('signature'); mocks.call.mockResolvedValue({ hash: 'th_confirmed' });
  mocks.request.mockImplementation(async (path: string) => {
    if (path === '/config') {
      return {
        network: 'ae_uat',
        operator: 'ak_operator',
        uploads: uploadPolicy,
        aci: [],
        contract: 'ct_test',
        likeMode: 'free',
        likeFee: '0',
        likeSponsorship: { enabled: true, authorization: 'signed-like' },
      };
    }
    if (path.startsWith('?')) return [];
    if (path === '/auth/challenge') {
      const id = 'a'.repeat(48);
      const expiresAt = Date.now() + 300000;
      const message = ['Superhero Shorts sign-in', `Origin: ${window.location.origin}`, 'Network: ae_uat',
        'Contract: ct_test', `Address: ${mocks.actor}`, `Nonce: ${id}`, `Expires: ${new Date(expiresAt).toISOString()}`,
        'This authenticates uploads and creator actions. It does not transfer tokens.'].join('\n');
      return { id, expiresAt, message };
    }
    if (path === '/auth/verify') return { address: mocks.actor, token: 'session', expiresAt: Date.now() + 1800000 };
    if (path === '/dashboard') return { ...dashboard, account: { ...dashboard.account, address: mocks.actor } };
    return {};
  });
});

it('rejects a substituted creator challenge before opening the wallet', async () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path, ...args) => {
    const response = await original(path, ...args);
    return path === '/auth/challenge' ? { ...response, message: 'Authorize a different operation' } : response;
  });
  const hook = renderHook(useShorts);
  await waitFor(() => expect(hook.result.current.config).toBeDefined());
  await act(async () => { await hook.result.current.signIn(); });
  expect(mocks.sign).not.toHaveBeenCalled();
  expect(mocks.request.mock.calls.some(([path]) => path === '/auth/verify')).toBe(false);
  expect(hook.result.current.message).toContain('Invalid Studio sign-in');
});

it.each([
  ['/shorts', 'feedError', new TypeError('Failed to fetch'), 'Check your connection and try again.', ru.errors.checkConnection],
  ['/shorts/studio', 'message', new ShortsApiError('Slow down', 429), 'Slow down', ru.errors.api.tooMany],
] as const)('translates an error already shown on %s', async (pathname, field, error, shown, translated) => {
  mocks.pathname = pathname;
  mocks.request.mockRejectedValue(error);
  const hook = renderHook(useShorts);
  await waitFor(() => expect(hook.result.current[field]).toBe(shown));
  try {
    await act(async () => { await changeLanguage('ru'); });
    expect(hook.result.current[field]).toBe(translated);
  } finally { await act(async () => { await changeLanguage('en'); }); }
});

describe('paginated feed integration', () => {
  it('starts Recent from page one even when the newest videos have been evicted', async () => {
    mocks.pathname = '/shorts';
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/config') return { ...await original(path, ...args), catalogPaging: true };
      if (!path.startsWith('/feed?')) return original(path, ...args);
      const start = Number(new URLSearchParams(path.split('?')[1]).get('cursor'));
      const items = Array.from({ length: 20 }, (_, i) => ({ ...clip, id: `paged-${start + i}`, createdAt: 100 - start - i }));
      return { items, next: start < 60 ? String(start + 20) : null };
    });
    const { result } = renderHook(useShorts);
    await waitFor(() => expect(result.current.feed).toHaveLength(20));
    await act(async () => { await result.current.loadMoreFeed(); });
    await act(async () => { await result.current.loadMoreFeed(); });
    await act(async () => { await result.current.loadMoreFeed(); });
    expect(result.current.feed).toHaveLength(60);
    expect(result.current.feed.some((item) => item.id === 'paged-0')).toBe(false);
    act(() => result.current.personal.update({ mode: 'recent' }));
    await waitFor(() => expect(result.current.feed[0]?.id).toBe('paged-0'));
    expect(result.current.feed).toHaveLength(20);
  });

  it('uses bounded public pages and state refresh without loading the private dashboard', async () => {
    mocks.pathname = '/shorts'; pagedFeed();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feed).toHaveLength(20));
    expect(hook.result.current.feedReady).toBe(true);
    await act(async () => { await hook.result.current.signIn(); });
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    expect(mocks.request.mock.calls.some(([path]) => path.startsWith('?') || path === '/dashboard' || path === '/performance')).toBe(false);
    act(() => hook.result.current.focusFeed('paged-2'));
    await act(async () => { await hook.result.current.loadMoreFeed(); });
    expect(hook.result.current.feed).toHaveLength(40);
    await act(async () => { await hook.result.current.refreshNow(); });
    expect(hook.result.current.feed).toHaveLength(40);
    expect(hook.result.current.feedWindow?.next).toBeNull();
    expect(mocks.request.mock.calls.filter(([path]) => path.startsWith('/feed?')).every(([path]) => !path.includes('limit='))).toBe(true);
    expect(mocks.request.mock.calls.filter(([path]) => path === '/feed/state').every(([, body]) => body.ids.length <= 20)).toBe(true);
    expect(hook.result.current.feed.every((item) => item.likes === 20)).toBe(true);
  });

  it('ignores a delayed old-account page and starts a fresh cursor for the new wallet', async () => {
    mocks.pathname = '/shorts'; pagedFeed(); const original = mocks.request.getMockImplementation()!;
    let finish!: (value: unknown) => void;
    mocks.request.mockImplementation((path: string, ...args: unknown[]) => {
      if (path.includes('/feed?') && path.includes('cursor=second')) return new Promise((resolve) => { finish = resolve; });
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feed).toHaveLength(20));
    let pending: Promise<void> | undefined;
    act(() => { pending = hook.result.current.loadMoreFeed(); });
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    mocks.actor = 'ak_other'; hook.rerender();
    await waitFor(() => expect(mocks.request.mock.calls.some(([path]) => path === '/feed?address=ak_other')).toBe(true));
    await act(async () => { finish({ items: [{ ...clip, id: 'old-wallet-result' }], next: null }); await pending; });
    expect(hook.result.current.feed.some((item) => item.id === 'old-wallet-result')).toBe(false);
  });

  it('keeps Like confirmation feedback while background window state catches up', async () => {
    mocks.pathname = '/shorts'; pagedFeed();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feed).toHaveLength(20));
    act(() => hook.result.current.setLike(hook.result.current.feed[0]));
    await act(async () => { await hook.result.current.confirmLike(); });
    const liked = hook.result.current.feed.find((item) => item.id === 'paged-0')!;
    expect(liked.liked).toBe(true);
    await act(async () => { await hook.result.current.refreshNow(); });
    expect(hook.result.current.feed.find((item) => item.id === liked.id)?.liked).toBe(true);
    expect(mocks.call).toHaveBeenCalledExactlyOnceWith('like', ['paged-0'], {});
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('preserves the current feed and exposes page errors for retry', async () => {
    mocks.pathname = '/shorts'; pagedFeed(); const original = mocks.request.getMockImplementation()!;
    let offline = true;
    mocks.request.mockImplementation((path: string, ...args: unknown[]) => {
      if (offline && path.includes('cursor=second')) return Promise.reject(new Error('offline'));
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feed).toHaveLength(20));
    await act(async () => { await hook.result.current.loadMoreFeed(); });
    expect(hook.result.current.feed).toHaveLength(20); expect(hook.result.current.feedWindow?.error).toContain('try again');
    offline = false; await act(async () => { await hook.result.current.loadMoreFeed(); });
    expect(hook.result.current.feed).toHaveLength(40); expect(hook.result.current.feedWindow?.error).toBe('');
  });
});

describe('Global Following integration', () => {
  const revision = 'a'.repeat(64);
  const prepare = () => {
    mocks.pathname = '/shorts'; mocks.followed = ['ak_other'];
    localStorage.setItem('superhero.shorts.preferences.v1', JSON.stringify({ mode: 'following' }));
    pagedFeed(); const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (
      path: string,
      body: { ids: string[] },
      ...args: unknown[]
    ) => {
      if (path === '/config') return { ...await original(path, body, ...args), followingPaging: true };
      if (path.startsWith('/feed/following?')) {
        return { items: [{ ...clip, id: 'old-followed' }], next: null, revision };
      }
      if (path === '/feed/following/state') return { items: body.ids.map((id) => ({ ...clip, id })), revision };
      return original(path, body, ...args);
    });
  };
  it('uses global Following and scoped state refresh without loading recent candidates', async () => {
    prepare(); const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feed.map((s) => s.id)).toEqual(['old-followed']));
    expect(mocks.request.mock.calls.some(([path]) => path.startsWith('/feed?'))).toBe(false);
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/feed/following/state', { address: 'ak_creator', ids: ['old-followed'] }, undefined, expect.anything()));
    const count = mocks.request.mock.calls.filter(([path]) => path.startsWith('/feed/following?')).length;
    const updates = mocks.request.mock.calls.filter(([path]) => path === '/feed/following/state').length;
    mocks.graphRevision += 1; hook.rerender();
    await waitFor(() => expect(mocks.request.mock.calls.filter(([path]) => path === '/feed/following/state').length).toBeGreaterThan(updates));
    expect(mocks.request.mock.calls.filter(([path]) => path.startsWith('/feed/following?'))).toHaveLength(count);
    expect(mocks.sign).not.toHaveBeenCalled(); expect(mocks.call).not.toHaveBeenCalled();
  });
  it('recovers from a missed graph event through the membership revision returned by state refresh', async () => {
    prepare(); const original = mocks.request.getMockImplementation()!; let changed = false;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/feed/following?') && changed) return { items: [{ ...clip, id: 'new-followed' }], next: null, revision: 'b'.repeat(64) };
      if (path === '/feed/following/state' && changed) return { items: [], revision: 'b'.repeat(64) };
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feed.map((s) => s.id)).toEqual(['old-followed']));
    changed = true; act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(hook.result.current.feed.map((s) => s.id)).toEqual(['new-followed']));
  });
  it('does not send a Following query for guests or substitute the recent catalog when unsupported', async () => {
    prepare(); mocks.actor = ''; const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feedReady).toBe(true));
    expect(mocks.request.mock.calls.some(([path]) => path.startsWith('/feed'))).toBe(false);
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => (
      path === '/config' ? { ...await original(path, ...args), followingPaging: false } : original(path, ...args)
    ));
    mocks.actor = 'ak_creator'; hook.rerender();
    await waitFor(() => expect(hook.result.current.feedWindow?.error).toBeTruthy());
    expect(hook.result.current.feed).toEqual([]);
    expect(mocks.request.mock.calls.some(([path]) => path.startsWith('/feed'))).toBe(false);
  });
});

describe('Shorts wallet session and recovery', () => {
  it('counts guest playback automatically even with the legacy opt-out saved', async () => {
    mocks.pathname = '/shorts'; mocks.actor = '';
    localStorage.setItem('superhero.shorts.preferences.v1', JSON.stringify({ measured: false }));
    const original = mocks.request.getMockImplementation()!;
    let views = 0;
    mocks.request.mockImplementation(async (path: string, body?: { seconds: number }) => {
      if (path.startsWith('?')) return [{ ...clip, views }];
      if (path.endsWith('/playback')) {
        if (body!.seconds >= 2) views = 1;
        return { accepted: true, views, engagement: { score: 0.5 } };
      }
      return original(path, body);
    });
    const { result } = renderHook(useShorts);
    await waitFor(() => expect(result.current.feed).toHaveLength(1));
    expect(result.current.authenticated).toBe(false);
    expect(result.current.personal.preferences).not.toHaveProperty('measured');
    await act(async () => { result.current.playback('video', 0, 'measured-token'); });
    expect(result.current.feed[0].views).toBe(0);
    await act(async () => { result.current.playback('video', 1.9, 'measured-token'); });
    expect(mocks.request.mock.calls.some(([path]) => path.endsWith('/playback'))).toBe(false);
    await act(async () => { result.current.playback('video', 2.5, 'measured-token'); });
    expect(result.current.feed[0].views).toBe(1);
    expect(mocks.request).toHaveBeenCalledWith('/video/playback', expect.objectContaining({ seconds: 2.5, source: 'for-you' }), undefined, { keepalive: true, timeout: 10000 });
    const event = mocks.request.mock.calls.find(([path]) => path.endsWith('/playback'))![1];
    expect(event).not.toHaveProperty('address');
    expect(event).not.toHaveProperty('token');
    expect(event.proof).toBe('signed-proof');
    act(() => result.current.personal.update({ topics: ['Art'] }));
    await act(async () => { result.current.playback('video', 4, 'measured-token'); });
    expect(result.current.feed[0].views).toBe(1);
    expect(mocks.request).toHaveBeenLastCalledWith('/video/playback', expect.objectContaining({ id: event.id, session: event.session, seconds: 4 }), undefined, { keepalive: true, timeout: 10000 });
  });
  it('stops restoring Studio when initial configuration fails and recovers on retry', async () => {
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/config') throw new Error('Offline');
      return original(path, ...args);
    });
    const { result } = renderHook(useShorts);
    await waitFor(() => expect(result.current.configError).toMatch(/settings couldn’t load/));
    expect(result.current.restoringCreatorSession).toBe(false);
    expect(mocks.sign).not.toHaveBeenCalled();
    mocks.request.mockImplementation(original);
    await act(async () => { await result.current.refreshNow(); });
    expect(result.current.configError).toBe('');
    expect(result.current.config).toBeDefined();
  });
  it('cancels a private preview when the connected account changes', async () => {
    const hook = await startLike();
    let finish!: (response: Response) => void;
    const fetchPreview = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchPreview);
    let pending!: Promise<boolean>;
    act(() => { pending = hook.result.current.reviewClip('private-draft'); });
    expect(fetchPreview).toHaveBeenCalledOnce();
    const [, options] = fetchPreview.mock.calls[0] as unknown as [string, RequestInit];
    const { signal } = options;
    mocks.actor = 'ak_another'; hook.rerender();
    expect(signal?.aborted).toBe(true);
    await act(async () => { finish(new Response('old private video', { headers: { 'Content-Type': 'video/mp4' } })); await pending; });
    expect(hook.result.current.preview).toBeUndefined();
  });
  it('rejects a successful non-video preview response instead of opening a broken player', async () => {
    const hook = await startLike();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { headers: { 'Content-Type': 'application/json' } })));
    await act(async () => { await hook.result.current.reviewClip('private-draft'); });
    expect(hook.result.current.message).toMatch(/didn’t return a video/);
    expect(hook.result.current.preview).toBeUndefined();
  });
  it('exposes an initial dashboard failure and clears it after a successful retry', async () => {
    const original = mocks.request.getMockImplementation()!;
    let unavailable = true;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/dashboard' && unavailable) throw new Error('Offline');
      return original(path, ...args);
    });
    const { result } = renderHook(useShorts);
    await waitFor(() => expect(result.current.config).toBeDefined());
    await act(async () => { await result.current.signIn(); });
    await waitFor(() => expect(result.current.dashboardError).toMatch(/couldn’t be updated/));
    expect(result.current.dashboard).toBeUndefined();
    unavailable = false;
    await act(async () => { await result.current.refreshNow(); });
    expect(result.current.dashboardError).toBe('');
    expect(result.current.dashboard).toEqual(dashboard);
  });

  it('retries analytics immediately and keeps the last report during refresh', async () => {
    const hook = await startLike();
    const original = mocks.request.getMockImplementation()!;
    const report = { days: 28, marker: 'last successful report' };
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/performance')) return report;
      return original(path, ...args);
    });
    await act(async () => { hook.result.current.refreshPerformance(); });
    await waitFor(() => expect(hook.result.current.performance).toEqual(report));
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/performance')) throw new Error('Analytics offline');
      return original(path, ...args);
    });
    await act(async () => { await hook.result.current.refreshNow(); });
    await waitFor(() => expect(hook.result.current.performanceError).toBe('Analytics offline'));
    expect(hook.result.current.performance).toEqual(report);
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/performance')) return { ...report, marker: 'updated' };
      return original(path, ...args);
    });
    await act(async () => { hook.result.current.refreshPerformance(); });
    await waitFor(() => expect(hook.result.current.performanceError).toBe(''));
    expect(hook.result.current.performance).toEqual({ ...report, marker: 'updated' });
  });

  it('starts a Like directly without a Studio session or sign-in signature', async () => {
    const { result } = await startLike(false);
    await act(async () => { await result.current.startLike(clip); });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.call).toHaveBeenCalledExactlyOnceWith('like', [clip.id], {});
    expect(mocks.request.mock.calls.some(([path]) => path.startsWith('/auth/'))).toBe(false);
    expect(result.current.feed[0]).toMatchObject({ likes: 10, liked: true });
    expect(result.current.authenticated).toBe(false);
  });

  it('shows signing feedback until the wallet signs, then hides it', async () => {
    const { result } = await startLike(false);
    let finishTransaction!: () => void;
    mocks.call.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishTransaction = resolve;
    }));
    let completion!: ReturnType<typeof result.current.startLike>;
    act(() => { completion = result.current.startLike(clip); });
    await waitFor(() => expect(mocks.call).toHaveBeenCalledOnce());
    expect(result.current.authenticated).toBe(false);
    expect(result.current.walletPending).toBe(true);
    expect(result.current.likePhase).toBe('signing');
    expect(result.current.like?.id).toBe(clip.id);
    await act(async () => { finishTransaction(); await completion; });
    expect(result.current.walletPending).toBe(false);
    expect(result.current.like).toBeUndefined();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.call).toHaveBeenCalledOnce();
  });

  it('keeps reward claims wallet-authorized without requiring a sponsorship session', async () => {
    const { result } = await startLike(false);
    await act(async () => { await result.current.claim(); });
    expect(mocks.call).toHaveBeenCalledExactlyOnceWith('claim', [], {});
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.request.mock.calls.some(([path]) => path.startsWith('/auth/'))).toBe(false);
    expect(result.current.authenticated).toBe(false);
  });

  it('does not depend on Studio authentication being available', async () => {
    const { result } = await startLike(false);
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/auth/')) throw new Error('Sign-in unavailable');
      return original(path, ...args);
    });
    await act(async () => { await result.current.startLike(clip); });
    expect(mocks.call).toHaveBeenCalledOnce();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(result.current.feed[0]).toMatchObject({ likes: 10, liked: true });
  });

  it('does not renew an expired Studio session to Like', async () => {
    const { result, rerender } = await startLike();
    const signed = mocks.sign.mock.calls.length;
    const authRequests = mocks.request.mock.calls.filter(([path]) => path.startsWith('/auth/')).length;
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 1800001);
    rerender();
    expect(result.current.authenticated).toBe(false);
    await act(async () => { await result.current.startLike(clip); });
    expect(mocks.sign).toHaveBeenCalledTimes(signed);
    expect(mocks.request.mock.calls.filter(([path]) => path.startsWith('/auth/'))).toHaveLength(authRequests);
    expect(mocks.call).toHaveBeenCalledExactlyOnceWith('like', [clip.id], {});
  });

  it('resumes only the explicit Like after a guest connects, without a second click', async () => {
    mocks.actor = '';
    const { result, rerender } = await startLike(false);
    let finish!: (value: string) => void;
    mocks.connect.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let connecting: Promise<unknown>;
    act(() => { connecting = result.current.startLike(clip); });
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce());
    expect(result.current.likePhase).toBe('connecting');
    expect(mocks.call).not.toHaveBeenCalled();
    mocks.actor = 'ak_connected'; rerender();
    await act(async () => { finish('ak_connected'); await connecting; });
    await waitFor(() => expect(mocks.call).toHaveBeenCalledOnce());
    expect(result.current.authenticated).toBe(false);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('keeps an RPC timeout visible and allows a deliberate retry after a declined connection', async () => {
    mocks.actor = '';
    const { result, rerender } = await startLike(false);
    mocks.connect.mockRejectedValueOnce(new Error('Wallet timed out'))
      .mockRejectedValueOnce(new Error('Operation rejected by user'))
      .mockResolvedValueOnce('ak_connected');
    await act(async () => { await result.current.startLike(clip); });
    expect(result.current).toMatchObject({ message: 'Wallet timed out', messageTone: 'error', likePhase: 'error' });
    await act(async () => { await result.current.startLike(clip); });
    expect(result.current).toMatchObject({ message: '', messageTone: 'info', likePhase: 'cancelled' });
    expect(mocks.call).not.toHaveBeenCalled();
    await act(async () => { await result.current.startLike(clip); });
    mocks.actor = 'ak_connected'; rerender();
    await waitFor(() => expect(mocks.call).toHaveBeenCalledOnce());
    expect(mocks.connect).toHaveBeenCalledTimes(3);
  });

  it('does not sign after a cancelled connection or a later unrelated connection', async () => {
    mocks.actor = '';
    const { result, rerender } = await startLike(false);
    await act(async () => { await result.current.startLike(clip); });
    expect(result.current.likePhase).toBe('cancelled');
    expect(result.current).toMatchObject({ message: '', messageTone: 'info', walletPending: false });
    await act(async () => { await result.current.connectForComments(); });
    expect(result.current).toMatchObject({ message: '', messageTone: 'info', walletPending: false });
    mocks.actor = 'ak_connected'; rerender();
    await waitFor(() => expect(result.current.actor).toBe('ak_connected'));
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('rejects a wrong network or signer before requesting Like sponsorship', async () => {
    const { result, rerender } = await startLike(false);
    mocks.network = 'ae_mainnet'; rerender();
    await act(async () => { await result.current.confirmLike(); });
    expect(result.current.message).toContain('testnet');
    mocks.network = 'ae_uat'; mocks.signer = 'ak_someone_else'; rerender();
    await act(async () => { await result.current.confirmLike(); });
    expect(result.current.message).toContain('does not match');
    expect(mocks.call).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(result.current.feed[0].likes).toBe(9);
  });

  it('updates a mined Like before slow receipts/refresh, and reconciles without double counting', async () => {
    const { result } = await startLike();
    const original = mocks.request.getMockImplementation()!;
    let receiptDone: (value: unknown) => void = () => undefined;
    let refreshDone: (value: unknown) => void = () => undefined;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/receipt') return new Promise((resolve) => { receiptDone = resolve; });
      if (path === '/dashboard') return new Promise((resolve) => { refreshDone = resolve; });
      return original(path, ...args);
    });
    await act(async () => { await result.current.confirmLike(); });
    expect(result.current.feed[0]).toMatchObject({ likes: 10, liked: true });
    expect(result.current.like).toBeUndefined();
    expect(result.current.busy).toBe(false);
    expect(result.current.walletPending).toBe(false);
    expect(result.current.message).toBe('');
    await act(async () => { receiptDone({}); refreshDone(dashboard); });
    expect(result.current.feed[0]).toMatchObject({ likes: 10, liked: true });
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => (
      path.startsWith('?') ? [{ ...clip, likes: 10, liked: true }] : original(path, ...args)
    ));
    await act(async () => { await result.current.refreshNow(); });
    expect(result.current.feed[0].likes).toBe(10);
    expect(mocks.call).toHaveBeenCalledTimes(1);
  });

  it('keeps pending/rejected Likes unchanged and permits one deliberate successful retry', async () => {
    const { result } = await startLike(false);
    let rejectPayment: (error: Error) => void = () => undefined;
    mocks.call.mockImplementationOnce(() => new Promise((_, reject) => {
      rejectPayment = reject;
    }));
    let payment: Promise<unknown>;
    act(() => { payment = result.current.confirmLike(); });
    await waitFor(() => expect(mocks.call).toHaveBeenCalledOnce());
    expect(result.current.feed[0]).toMatchObject({ likes: 9, liked: false });
    await act(async () => { rejectPayment(new Error('Rejected by user')); await payment; });
    expect(result.current.feed[0]).toMatchObject({ likes: 9, liked: false });
    expect(result.current.like?.id).toBe(clip.id);
    expect(result.current.likePhase).toBe('cancelled');
    expect(result.current).toMatchObject({ message: '', messageTone: 'info', walletPending: false });
    await act(async () => { await result.current.startLike(clip); });
    expect(result.current.feed[0]).toMatchObject({ likes: 10, liked: true });
  });

  it('leaves pending Like feedback to the shared transaction notification', async () => {
    const { result } = await startLike();
    mocks.call.mockRejectedValueOnce(new WalletActionPending('Transaction sent. Waiting for confirmation.'));
    await act(async () => { await result.current.confirmLike(); });
    expect(result.current.message).toBe('');
    expect(result.current.feed[0]).toMatchObject({ likes: 9, liked: false });
  });

  it('does not add another count when a feed poll observes the Like while signing', async () => {
    const { result } = await startLike();
    const original = mocks.request.getMockImplementation()!;
    let finish: (value: unknown) => void = () => undefined;
    let finishRead: (value: unknown) => void = () => undefined;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => (
      path.startsWith('?') ? new Promise((resolve) => { finishRead = resolve; }) : original(path, ...args)
    ));
    // Start a poll using the same topic refresh path before the payment begins.
    act(() => result.current.setTopic('Art'));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(expect.stringContaining('topic=Art')));
    mocks.call.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let payment: Promise<unknown>;
    act(() => { payment = result.current.confirmLike(); });
    await waitFor(() => expect(mocks.call).toHaveBeenCalledOnce());
    await act(async () => { finishRead([{ ...clip, likes: 10, liked: true }]); });
    expect(result.current.feed[0].likes).toBe(10);
    await act(async () => { finish({ hash: 'th_confirmed' }); await payment; });
    expect(result.current.feed[0]).toMatchObject({ likes: 10, liked: true });
  });

  it('does not carry a confirmed Like into another wallet and allows later canonical correction', async () => {
    const { result, rerender } = await startLike();
    await act(async () => { await result.current.confirmLike(); });
    expect(result.current.feed[0].likes).toBe(10);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 120001);
    await act(async () => { await result.current.refreshNow(); });
    expect(result.current.feed[0]).toMatchObject({ likes: 9, liked: false });
    act(() => result.current.setLike(clip));
    await act(async () => { await result.current.confirmLike(); });
    expect(result.current.feed[0].liked).toBe(true);
    mocks.actor = 'ak_another'; rerender();
    await waitFor(() => expect(result.current.feed[0].liked).toBe(false));
    await act(async () => { await result.current.refreshNow(); });
    expect(result.current.feed[0]).toMatchObject({ likes: 9, liked: false });
  });

  it('ignores confirmation UI updates when the wallet changed while signing', async () => {
    const { result, rerender } = await startLike();
    let finish: (value: unknown) => void = () => undefined;
    mocks.call.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let payment: Promise<unknown>;
    act(() => { payment = result.current.confirmLike(); });
    await waitFor(() => expect(mocks.call).toHaveBeenCalledOnce());
    mocks.actor = 'ak_another'; rerender();
    await act(async () => { finish({ hash: 'th_confirmed' }); await payment; });
    expect(result.current.feed[0]).toMatchObject({ likes: 9, liked: false });
  });

  it('shows the prepared upload immediately while the dashboard refresh is still pending', async () => {
    vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array(32).buffer } });
    const { result } = renderHook(useShorts);
    await waitFor(() => expect(result.current.config).toBeDefined());
    await act(async () => { await result.current.signIn(); });
    await waitFor(() => expect(result.current.dashboard).toEqual(dashboard));
    const prepared = { id: 'new-upload', creator: 'ak_creator', status: 'pending' };
    const original = mocks.request.getMockImplementation()!;
    let finishRefresh: (value: unknown) => void = () => undefined;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/uploads') {
        return {
          ...uploadedVideo, id: 'new-upload', parts: [], partSize: 1048576, expires: Date.now() + 60000, complete: true, status: 'uploading',
        };
      }
      if (path === '/uploads/new-upload/finish') {
        return {
          id: 'new-upload', status: 'ready', complete: true, video: prepared,
        };
      }
      if (path === '/new-upload/publication') return { ...prepared, publicationStatus: 'draft' };
      if (path === '/new-upload/publish') return { ...prepared, publicationStatus: 'published' };
      if (path === '/dashboard') return new Promise((resolve) => { finishRefresh = resolve; });
      return original(path, ...args);
    });
    const file = new File(['video'], 'owned.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
    const data = new FormData(); data.set('file', file); data.set('title', 'Owned clip'); data.set('rights', 'true');
    let uploading: Promise<unknown>;
    act(() => { uploading = result.current.publishUpload(data, 'key'); });
    await waitFor(() => expect(result.current.preparedUpload?.video.id).toBe('new-upload'));
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(result.current.uploadPublication?.status).toBe('published');
    await act(async () => {
      finishRefresh({ ...dashboard, shorts: [prepared] });
      await uploading;
    });
  });

  it('recovers a lost queue acknowledgement by polling the accepted job, without uploading or submitting twice', async () => {
    vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array(32).buffer } });
    const { result } = renderHook(useShorts);
    await waitFor(() => expect(result.current.config).toBeDefined());
    await act(async () => { await result.current.signIn(); });
    const original = mocks.request.getMockImplementation()!;
    const job = {
      ...uploadedVideo, id: 'saved', parts: [0], partSize: 1048576, complete: false, status: 'uploading', expires: Date.now() + 60000,
    };
    const video = { ...clip, id: 'saved', creator: 'ak_creator' };
    let reads = 0;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/uploads') return job;
      if (path === '/uploads/saved/finish') throw new TypeError('Acknowledgement lost');
      if (path === '/uploads/saved') {
        reads += 1;
        if (reads === 1) return { ...job, status: 'queued' };
        if (reads === 2) return { ...job, status: 'processing' };
        return {
          ...job, status: 'ready', complete: true, video,
        };
      }
      if (path === '/saved/publication') return { ...video, publicationStatus: 'draft' };
      if (path === '/saved/publish') return { ...video, publicationStatus: 'published' };
      return original(path, ...args);
    });
    const file = new File(['video'], 'owned.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
    const data = new FormData(); data.set('file', file); data.set('title', 'Owned clip'); data.set('rights', 'true');
    await act(async () => { await result.current.publishUpload(data, 'key'); });
    expect(result.current.uploadPublication?.status).toBe('published');
    expect(reads).toBe(3);
    expect(mocks.request.mock.calls.filter(([path]) => path === '/uploads')).toHaveLength(1);
    expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/finish'))).toHaveLength(1);
    expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/publish'))).toHaveLength(1);
    expect(mocks.request.mock.calls.some(([path]) => path.includes('/parts/'))).toBe(false);
  });

  it('keeps an accepted job resumable but never publishes it after a wallet change while polling', async () => {
    vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array(32).buffer } });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    await act(async () => { await hook.result.current.signIn(); });
    const original = mocks.request.getMockImplementation()!;
    const job = {
      ...uploadedVideo, id: 'saved', parts: [0], partSize: 1048576, complete: false, status: 'queued', expires: Date.now() + 60000,
    };
    let finishRead: (value: unknown) => void = () => undefined;
    let readSignal: AbortSignal | undefined;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/uploads') return job;
      if (path === '/uploads/saved') {
        readSignal = (args[2] as { signal: AbortSignal }).signal;
        return new Promise((resolve) => { finishRead = resolve; });
      }
      return original(path, ...args);
    });
    const file = new File(['video'], 'owned.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
    const data = new FormData(); data.set('file', file); data.set('title', 'Owned clip'); data.set('rights', 'true');
    let uploading: Promise<unknown>;
    act(() => { uploading = hook.result.current.publishUpload(data, 'key'); });
    await waitFor(() => expect(readSignal).toBeDefined(), { timeout: 2500 });
    mocks.actor = 'ak_other'; hook.rerender();
    expect(readSignal!.aborted).toBe(true);
    await act(async () => {
      finishRead({
        ...job, status: 'ready', complete: true, video: { ...clip, id: 'saved' },
      });
      await uploading;
    });
    expect(hook.result.current.preparedUpload).toBeUndefined();
    expect(mocks.request.mock.calls.some(([path]) => path.endsWith('/publish'))).toBe(false);
    expect(Object.values(localStorage).some((value) => String(value).includes('saved'))).toBe(true);
  });

  it('drops private data and payment review when the wallet account changes', async () => {
    const { result, rerender } = renderHook(useShorts);
    await waitFor(() => expect(result.current.config).toBeDefined());
    await act(async () => { await result.current.signIn(); });
    await waitFor(() => expect(result.current.dashboard).toEqual(dashboard));
    act(() => {
      result.current.setClaimReview(true);
      result.current.setUploadDraft({
        step: 1,
        title: 'Private draft',
        description: '',
        topic: 'Art',
        language: 'und',
        captions: '',
        synthetic: false,
        sponsored: false,
        rights: false,
      });
    });
    const previousAccountClaim = result.current.claim;
    mocks.actor = 'ak_another'; rerender();
    expect(result.current.authenticated).toBe(false);
    expect(result.current.dashboard).toBeUndefined();
    expect(result.current.claimReview).toBe(false);
    expect(result.current.uploadDraft).toBeUndefined();
    await act(async () => { await previousAccountClaim(); });
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('wallet rejection restores review and permits one deliberate retry, without duplicate signing', async () => {
    const { result } = renderHook(useShorts);
    await waitFor(() => expect(result.current.config).toBeDefined());
    await act(async () => { await result.current.signIn(); });
    const short = { id: 'video', title: 'Owned clip' } as Parameters<typeof result.current.setLike>[0];
    act(() => result.current.setLike(short));
    mocks.call.mockRejectedValueOnce(new Error('Rejected by user'));
    await act(async () => {
      await Promise.all([result.current.confirmLike(), result.current.confirmLike()]);
    });
    expect(mocks.call).toHaveBeenCalledTimes(1);
    expect(result.current.like).toEqual(short);
    expect(result.current.walletPending).toBe(false);
    expect(result.current.busy).toBe(false);
    expect(result.current).toMatchObject({ message: '', messageTone: 'info', likePhase: 'cancelled' });
    await act(async () => { await result.current.confirmLike(); });
    expect(mocks.call).toHaveBeenCalledTimes(2);
    expect(result.current.like).toBeUndefined();
    expect(result.current.messageTone).toBe('success');
  });
});

describe('Shared links remain separate from the discovery feed', () => {
  it('loads an active paid video by link even when it is not returned by the feed', async () => {
    mocks.pathname = '/shorts'; mocks.search = '?short=hidden';
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/shared/hidden')) {
        return {
          ...clip, id: 'hidden', status: 'rejected', contentWarning: 'feed-excluded',
        };
      }
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feedReady).toBe(true));
    expect(hook.result.current.feed).toMatchObject([{ id: 'hidden', contentWarning: 'feed-excluded' }]);
    mocks.search = ''; hook.rerender();
    await waitFor(() => expect(hook.result.current.shared).toBe(false));
    expect(hook.result.current.feed).toEqual([]);
  });

  it.each(['', '?short=flagged'])('filters the loaded feed and shared links locally %s', async (search) => {
    mocks.pathname = '/shorts';
    mocks.search = search;
    const original = mocks.request.getMockImplementation()!;
    const flagged = { ...clip, id: 'flagged', nsfw: true };
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/shared/')) return flagged;
      if (path.startsWith('?')) return [clip, flagged];
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feedReady).toBe(true));
    const hasFlagged = () => hook.result.current.feed.some((item) => item.id === flagged.id);
    expect(hasFlagged()).toBe(false);
    const requests = mocks.request.mock.calls.length;
    mocks.showNsfw = true;
    hook.rerender();
    expect(hasFlagged()).toBe(true);
    mocks.showNsfw = false;
    hook.rerender();
    expect(hasFlagged()).toBe(false);
    expect(mocks.request).toHaveBeenCalledTimes(requests);
  });

  it('does not fall back to a cached clip when a shared link becomes unavailable', async () => {
    mocks.pathname = '/shorts'; mocks.search = '?short=expired';
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/shared/')) throw new ShortsApiError('Video is not available', 404);
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.feedReady).toBe(true));
    expect(hook.result.current.feed).toEqual([]);
  });
});

const enableConnectedStudio = () => {
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (
    path: string,
    body?: { address?: string },
    ...args: unknown[]
  ) => {
    if (path === '/config') return { ...await original(path), creatorAccess: 'connected-wallet', uploads: undefined };
    if (path === '/auth/connect') {
      return {
        address: body?.address, token: `connected-${body?.address}`, kind: 'connected-wallet', expiresAt: Date.now() + 1800000,
      };
    }
    return original(path, body, ...args);
  });
};

function delayConnectedStudioSession() {
  enableConnectedStudio();
  const original = mocks.request.getMockImplementation()!;
  let finish: (value: unknown) => void = () => undefined;
  const pending = new Promise((resolve) => { finish = resolve; });
  mocks.request.mockImplementation((path, body, ...args) => {
    if (path === '/auth/connect' && body?.address === 'ak_creator') return pending;
    return original(path, body, ...args);
  });
  return () => finish({
    address: 'ak_creator', token: 'late', kind: 'connected-wallet', expiresAt: Date.now() + 60000,
  });
}

describe('Connection-only local Studio', () => {
  it('opens all creator data from the main connection and requests only the claim transaction', async () => {
    enableConnectedStudio();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.dashboard).toEqual(dashboard));
    expect(hook.result.current.authenticated).toBe(true);
    expect(mocks.request.mock.calls.filter(([path]) => path === '/auth/connect')).toHaveLength(1);
    expect(mocks.request).toHaveBeenCalledWith('/auth/connect', { address: 'ak_creator' });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.openModal).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
    await act(async () => { await hook.result.current.claim(); });
    expect(mocks.call).toHaveBeenCalledExactlyOnceWith('claim', [], {});
    expect(mocks.request.mock.calls.some(([path]) => path === '/auth/challenge' || path === '/auth/verify')).toBe(false);
    hook.unmount();
    mocks.pathname = '/shorts/studio/upload';
    const again = renderHook(useShorts);
    await waitFor(() => expect(again.result.current.authenticated).toBe(true));
    expect(mocks.request.mock.calls.filter(([path]) => path === '/auth/connect')).toHaveLength(1);
  });

  it('renews an expired connected session automatically without a signature', async () => {
    enableConnectedStudio();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 1800001);
    hook.rerender();
    await waitFor(() => expect(mocks.request.mock.calls.filter(([path]) => path === '/auth/connect')).toHaveLength(2));
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('keeps local Studio readable when the API has no adaptive upload service', async () => {
    enableConnectedStudio();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    expect(hook.result.current.uploadMaxBytes).toBe(0);
    await act(async () => { await hook.result.current.publishUpload(new FormData(), 'local-draft'); });
    expect(hook.result.current.message).toContain('Upload settings are unavailable');
    expect(mocks.request.mock.calls.some(([path]) => path === '/uploads')).toBe(false);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('revokes a late connection for a previous account and clears data on disconnect', async () => {
    const finish = delayConnectedStudioSession();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/auth/connect', { address: 'ak_creator' }));
    mocks.actor = 'ak_other'; hook.rerender();
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    await act(async () => { finish(); });
    expect(mocks.request.mock.calls.filter(([path]) => path === '/auth/logout')).toEqual([
      ['/auth/logout', {}, 'late', { keepalive: true, timeout: 10000 }],
    ]);
    expect(getDefaultStore().get(creatorSessionAtom)?.address).toBe('ak_other');
    mocks.actor = ''; hook.rerender();
    expect(hook.result.current.dashboard).toBeUndefined();
    expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined();
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('revokes a connection that completes after leaving Studio', async () => {
    const finish = delayConnectedStudioSession();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/auth/connect', { address: 'ak_creator' }));
    hook.unmount();
    await act(async () => { finish(); });
    expect(mocks.request).toHaveBeenCalledWith('/auth/logout', {}, 'late', { keepalive: true, timeout: 10000 });
    expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined();
  });

  it('keeps a shared connection adopted by a remounted Studio', async () => {
    const finish = delayConnectedStudioSession();
    const previous = renderHook(useShorts);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/auth/connect', { address: 'ak_creator' }));
    previous.unmount();
    const current = renderHook(useShorts);
    await waitFor(() => expect(current.result.current.config?.creatorAccess).toBe('connected-wallet'));
    await act(async () => { finish(); });
    await waitFor(() => expect(current.result.current.authenticated).toBe(true));
    expect(getDefaultStore().get(creatorSessionAtom)?.token).toBe('late');
    expect(mocks.request.mock.calls.filter(([path]) => path === '/auth/connect')).toHaveLength(1);
    expect(mocks.request.mock.calls.filter(([path]) => path === '/auth/logout')).toHaveLength(0);
  });

  it('shows a recoverable API connection error instead of opening the wallet or retrying in a loop', async () => {
    enableConnectedStudio();
    const original = mocks.request.getMockImplementation()!;
    let offline = true;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/auth/connect' && offline) throw new Error('Studio is offline');
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.creatorConnectionError).toBe('Studio is offline'));
    expect(hook.result.current.restoringCreatorSession).toBe(false);
    expect(mocks.request.mock.calls.filter(([path]) => path === '/auth/connect')).toHaveLength(1);
    offline = false;
    await act(async () => { await hook.result.current.signIn(); });
    await waitFor(() => expect(hook.result.current.authenticated).toBe(true));
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('never grants operator tools to a connection-only session for the operator address', async () => {
    mocks.actor = 'ak_operator';
    enableConnectedStudio();
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.dashboard).toEqual({ ...dashboard, account: { ...dashboard.account, address: 'ak_operator' } }));
    expect(hook.result.current.isOperator).toBe(false);
    expect(mocks.request.mock.calls.some(([path]) => path === '/review')).toBe(false);
  });
});

describe('Creator access follows the main wallet', () => {
  it('restores verified access after leaving Shorts without reconnecting or signing again', async () => {
    const first = await startLike();
    first.unmount();
    mocks.pathname = '/shorts/studio/upload';
    const second = renderHook(useShorts);
    await waitFor(() => expect(second.result.current.dashboard).toEqual(dashboard));
    expect(second.result.current.authenticated).toBe(true);
    await act(async () => { await second.result.current.signIn(); });
    expect(mocks.sign).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('Address: ak_creator'),
      'ak_creator',
    );
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('shorts:creator-session')).toContain('ct_test');
  });

  it('uses the main connect dialog for guests and never reconnects a connected account', async () => {
    mocks.actor = '';
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    await act(async () => { await hook.result.current.signIn(); });
    expect(mocks.openModal).toHaveBeenCalledWith({ name: 'connect-wallet' });
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
    mocks.actor = 'ak_creator'; hook.rerender();
    await act(async () => { await hook.result.current.signIn(); });
    expect(mocks.sign).toHaveBeenCalledOnce();
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('keeps a signed session across the old cutoff and checks the original deadline on wake', async () => {
    const original = mocks.request.getMockImplementation()!;
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    mocks.request.mockImplementation(async (path, ...args) => (path === '/auth/verify'
      ? {
        address: mocks.actor, token: 'day', kind: 'wallet-signature', expiresAt,
      }
      : original(path, ...args)));
    const sync = renderHook(() => useSyncShortsWalletSession(mocks.actor));
    const first = await startLike();
    first.unmount();
    const now = vi.spyOn(Date, 'now').mockReturnValue(expiresAt - 60000);
    try {
      act(() => { window.dispatchEvent(new Event('pageshow')); });
      const studio = renderHook(useShorts);
      await waitFor(() => expect(studio.result.current.dashboard).toEqual(dashboard));
      expect(studio.result.current.authenticated).toBe(true);
      expect(mocks.request).toHaveBeenCalledWith('/dashboard', undefined, 'day');
      expect(JSON.parse(sessionStorage.getItem('shorts:creator-session')!).expiresAt).toBe(expiresAt);
      now.mockReturnValue(expiresAt);
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(studio.result.current.authenticated).toBe(false);
      expect(studio.result.current.dashboard).toBeUndefined();
      expect(sessionStorage.getItem('shorts:creator-session')).toBeNull();
      expect(mocks.sign).toHaveBeenCalledOnce();
      expect(mocks.disconnect).not.toHaveBeenCalled();
      studio.unmount();
    } finally {
      now.mockRestore();
      sync.unmount();
    }
  });

  it('restores a day-long session on reload and drops the cached token at expiry', async () => {
    const first = await startLike();
    first.unmount();
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    const session = { ...getDefaultStore().get(creatorSessionAtom)!, expiresAt };
    sessionStorage.setItem('shorts:creator-session', JSON.stringify(session));
    const now = vi.spyOn(Date, 'now').mockReturnValue(expiresAt - 1);
    try {
      vi.resetModules();
      const restored = await import('../shorts-wallet-session');
      expect(getDefaultStore().get(restored.creatorSessionAtom)).toEqual(session);
      now.mockReturnValue(expiresAt);
      vi.resetModules();
      const expired = await import('../shorts-wallet-session');
      expect(getDefaultStore().get(expired.creatorSessionAtom)).toBeUndefined();
      expect(sessionStorage.getItem('shorts:creator-session')).toBeNull();
    } finally {
      now.mockRestore();
      // The fresh modules initialised the shared i18next again, without the Shorts copy.
      await loadRouteCopy('shorts');
    }
  });

  it('expires a shorter token on time without showing a pending Studio message in the feed', async () => {
    const first = await startLike();
    first.unmount();
    const { expiresAt } = getDefaultStore().get(creatorSessionAtom)!;
    mocks.pathname = '/shorts';
    vi.useFakeTimers({ now: expiresAt - 1000 });
    try {
      const feed = renderHook(useShorts);
      const sync = renderHook(() => useSyncShortsWalletSession(mocks.actor));
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined();
      expect(feed.result.current.message).toBe('');
      expect(mocks.sign).toHaveBeenCalledOnce();
      expect(mocks.disconnect).not.toHaveBeenCalled();
      sync.unmount();
      feed.unmount();
    } finally { vi.useRealTimers(); }
  });

  it('clears private access when the main wallet switches or disconnects outside Shorts', async () => {
    const first = await startLike(); first.unmount();
    const sync = renderHook(({ address }) => useSyncShortsWalletSession(address), { initialProps: { address: 'ak_creator' } });
    expect(getDefaultStore().get(creatorSessionAtom)).toBeDefined();
    sync.rerender({ address: 'ak_other' });
    expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined();
    expect(sessionStorage.getItem('shorts:creator-session')).toBeNull();
    expect(mocks.request).toHaveBeenCalledWith('/auth/logout', {}, 'session', { keepalive: true, timeout: 10000 });
    sync.rerender({ address: 'ak_creator' });
    const second = await startLike(); second.unmount();
    sync.rerender({ address: '' });
    expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined();
  });

  it('does not leak credentials to another API and still clears browser access when logout is offline', async () => {
    const first = await startLike(); first.unmount();
    const valid = getDefaultStore().get(creatorSessionAtom)!;
    mocks.request.mockClear();
    expect(await revokeCreatorSession({ ...valid, api: 'https://other.example.com' })).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.request.mockRejectedValue(new Error('Offline'));
    act(() => getDefaultStore().set(creatorSessionAtom, undefined));
    expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined();
    expect(sessionStorage.getItem('shorts:creator-session')).toBeNull();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/auth/logout', {}, valid.token, { keepalive: true, timeout: 10000 }));
  });

  it.each([{ api: 'http://other.invalid' }, { network: 'ae_mainnet' }, { contract: 'ct_other' }])('does not restore a session with a changed scope: %j', async (change) => {
    const first = await startLike(); first.unmount();
    const valid = getDefaultStore().get(creatorSessionAtom)!;
    act(() => getDefaultStore().set(creatorSessionAtom, { ...valid, ...change }));
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    expect(hook.result.current.authenticated).toBe(false);
    expect(mocks.sign).toHaveBeenCalledOnce();
  });

  it('invalidates a revoked server session without disconnecting the main wallet', async () => {
    const first = await startLike(); first.unmount();
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/dashboard') throw new ShortsApiError('Session expired', 401);
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined());
    expect(hook.result.current.actor).toBe('ak_creator');
    await waitFor(() => expect(hook.result.current.authenticated).toBe(false));
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('discards verification completed after the connected account changed', async () => {
    const original = mocks.request.getMockImplementation()!;
    let finish: (value: unknown) => void = () => undefined;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/auth/verify') return new Promise((resolve) => { finish = resolve; });
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    let operation: Promise<unknown>;
    act(() => { operation = hook.result.current.signIn(); });
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/auth/verify', { id: 'a'.repeat(48), signature: 'signature' }));
    mocks.actor = 'ak_other'; hook.rerender();
    await act(async () => { finish({ address: 'ak_creator', token: 'old', expiresAt: Date.now() + 60000 }); await operation; });
    expect(getDefaultStore().get(creatorSessionAtom)).toBeUndefined();
    expect(mocks.request).toHaveBeenCalledWith('/auth/logout', {}, 'old', { keepalive: true, timeout: 10000 });
  });
});

it('verifies the existing wallet once and continues the requested upload without reconnecting', async () => {
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array(32).buffer } });
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
    if (path === '/uploads') {
      return {
        ...uploadedVideo, id: 'draft', parts: [], partSize: 1048576, complete: true, status: 'uploading', expires: Date.now() + 60000,
      };
    }
    if (path === '/uploads/draft/finish') {
      return {
        id: 'draft', status: 'ready', complete: true, video: { ...clip, id: 'draft', creator: 'ak_creator' },
      };
    }
    if (path === '/draft/publication') return { ...clip, id: 'draft', publicationStatus: 'draft' };
    if (path === '/draft/publish') {
      return {
        ...clip, id: 'draft', creator: 'ak_creator', publicationStatus: 'published',
      };
    }
    return original(path, ...args);
  });
  const hook = renderHook(useShorts);
  await waitFor(() => expect(hook.result.current.config).toBeDefined());
  const file = new File(['video'], 'owned.mp4', { type: 'video/mp4' });
  Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
  const data = new FormData(); data.set('file', file); data.set('title', 'Owned clip');
  mocks.sign.mockRejectedValueOnce(new Error('Rejected by user'));
  await act(async () => { await hook.result.current.publishUpload(data, 'draft-key'); });
  expect(mocks.request.mock.calls.some(([path]) => path === '/uploads')).toBe(false);
  expect(hook.result.current.preparedUpload).toBeUndefined();
  await act(async () => { await hook.result.current.publishUpload(data, 'draft-key'); });
  expect(hook.result.current.preparedUpload?.video.id).toBe('draft');
  expect(hook.result.current.authenticated).toBe(true);
  expect(mocks.connect).not.toHaveBeenCalled();
  expect(mocks.disconnect).not.toHaveBeenCalled();
  expect(mocks.call).not.toHaveBeenCalled();
  const count = mocks.sign.mock.calls.length;
  await act(async () => { await hook.result.current.publishUpload(data, 'draft-key'); });
  expect(mocks.sign).toHaveBeenCalledTimes(count);
});

it('publishes for free and resumes a confirmed video after a lost response without submitting again', async () => {
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array(32).buffer } });
  const original = mocks.request.getMockImplementation()!;
  let attempts = 0;
  mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
    if (path === '/uploads') {
      return {
        ...uploadedVideo, id: 'free', parts: [], partSize: 1048576, complete: true, status: 'uploading', expires: Date.now() + 60000,
      };
    }
    if (path === '/uploads/free/finish') {
      return {
        id: 'free', status: 'ready', complete: true, video: { ...clip, id: 'free', creator: mocks.actor },
      };
    }
    if (path === '/free/publication') {
      return {
        ...clip, id: 'free', creator: mocks.actor, publicationStatus: attempts ? 'published' : 'draft',
      };
    }
    if (path === '/free/publish') {
      attempts += 1;
      if (attempts === 1) throw new Error('Connection lost');
      return {
        ...clip, id: 'free', creator: mocks.actor, publicationStatus: 'published',
      };
    }
    return original(path, ...args);
  });
  const { result } = renderHook(useShorts);
  await waitFor(() => expect(result.current.config).toBeDefined());
  await act(async () => { await result.current.signIn(); });
  mocks.sign.mockClear();
  const file = new File(['video'], 'owned.mp4');
  Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
  const data = new FormData(); data.set('file', file);
  await act(async () => { await result.current.publishUpload(data, 'same-video'); });
  expect(result.current.uploadPublication?.status).toBe('error');
  expect(result.current.preparedUpload?.video.id).toBe('free');
  await act(async () => { await Promise.all([result.current.publishUpload(data, 'same-video'), result.current.publishUpload(data, 'same-video')]); });
  expect(result.current.uploadPublication?.status).toBe('published');
  expect(attempts).toBe(1);
  expect(mocks.request.mock.calls.filter(([path]) => path === '/uploads')).toHaveLength(1);
  expect(mocks.call).not.toHaveBeenCalled(); expect(mocks.sign).not.toHaveBeenCalled();
});

it('accepts one Publish during review and observes approval and mined success without another action', async () => {
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array(32).buffer } });
  const original = mocks.request.getMockImplementation()!;
  let state: Short = {
    ...clip, id: 'reviewed', creator: mocks.actor, moderation: 'pending', publicationStatus: 'draft',
  };
  mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
    if (path === '/uploads') {
      return {
        ...uploadedVideo, id: 'reviewed', parts: [0], partSize: 1048576, complete: true, status: 'ready', expires: 1, video: state,
      };
    }
    if (path === '/reviewed/publication') return state;
    if (path === '/reviewed/publish') {
      state = { ...state, publicationPending: true, publicationRequest: 'reviewing' };
      return state;
    }
    return original(path, ...args);
  });
  const hook = renderHook(useShorts);
  await waitFor(() => expect(hook.result.current.config).toBeDefined());
  await act(async () => { await hook.result.current.signIn(); });
  vi.useFakeTimers();
  try {
    const file = new File(['video'], 'reviewed.mp4');
    Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
    const data = new FormData(); data.set('file', file);
    await act(async () => { await hook.result.current.publishUpload(data, 'reviewed'); });
    expect(hook.result.current.busy).toBe(false);
    expect(hook.result.current.uploadPublication?.status).toBe('reviewing');
    expect(hook.result.current.messageTone).toBe('info');
    expect(hook.result.current.message).toContain('automatically after approval');
    state = { ...state, moderation: 'approved', publicationRequest: 'preparing' };
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(hook.result.current.uploadPublication?.status).toBe('rechecking');
    state = { ...state, publicationRequest: 'signed', publicationExecution: 'ok' };
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(hook.result.current.uploadPublication?.status).toBe('registered');
    state = { ...state, publicationStatus: 'published', publicationRequest: 'confirmed' };
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(hook.result.current.uploadPublication?.status).toBe('published');
    expect(mocks.request.mock.calls.filter(([path]) => path === '/reviewed/publish')).toHaveLength(1);
    expect(mocks.call).not.toHaveBeenCalled();
  } finally { hook.unmount(); vi.useRealTimers(); }
});

it('releases the creator action on a mined registration and enables sharing when delivery becomes public', async () => {
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array(32).buffer } });
  const original = mocks.request.getMockImplementation()!;
  let publicDelivery = false;
  mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
    if (path === '/uploads') {
      return {
        ...uploadedVideo,
        id: 'mined',
        parts: [0],
        partSize: 1048576,
        complete: true,
        status: 'ready',
        expires: 1,
        video: { ...clip, id: 'mined', creator: mocks.actor },
      };
    }
    if (path === '/mined/publication') {
      return publicDelivery
        ? {
          ...clip, id: 'mined', publicationStatus: 'published', publicationRequest: 'confirmed',
        }
        : {
          ...clip, id: 'mined', publicationStatus: 'draft', publicationRequest: 'signed', publicationExecution: 'ok',
        };
    }
    return original(path, ...args);
  });
  const { result } = renderHook(useShorts);
  await waitFor(() => expect(result.current.config).toBeDefined());
  await act(async () => { await result.current.signIn(); });
  const file = new File(['video'], 'original.mp4');
  Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
  const data = new FormData(); data.set('file', file);
  await act(async () => { await result.current.publishUpload(data, 'original'); });
  expect(result.current.busy).toBe(false);
  expect(result.current.uploadPublication?.status).toBe('registered');
  publicDelivery = true;
  await waitFor(() => expect(result.current.uploadPublication?.status).toBe('published'), { timeout: 7000 });
  expect(mocks.request.mock.calls.some(([path]) => path === '/mined/publish')).toBe(false);
});

describe('Paged Studio integration', () => {
  const prepare = () => {
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path === '/config') return { ...await original(path, ...args), studioPaging: true, catalogPaging: true };
      if (path.startsWith('/studio/summary?')) return { ...dashboard, period: { days: Number(new URLSearchParams(path.split('?')[1]).get('days')) }, library: { all: 121 } };
      if (path.startsWith('/studio/content?')) {
        return {
          items: [{ ...clip, id: 'older-short' }], total: 121, next: 'second', previous: 'first',
        };
      }
      if (path.startsWith('/studio/video/')) return { video: { ...clip, id: 'older-short' } };
      return original(path, ...args);
    });
  };
  it('uses bounded summary and server library reads; resets the cursor when the period changes', async () => {
    prepare(); mocks.pathname = '/shorts/studio/content'; mocks.search = '?sort=views&cursor=second';
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    await act(async () => { await hook.result.current.signIn(); });
    await waitFor(() => expect(hook.result.current.studioContent.data?.total).toBe(121));
    await waitFor(() => expect(hook.result.current.dashboard?.library?.all).toBe(121));
    expect(mocks.request.mock.calls.some(([path]) => path === '/dashboard' || path.startsWith('?') || path.startsWith('/feed'))).toBe(false);
    const query = new URLSearchParams(mocks.request.mock.calls.find(([path]) => path.startsWith('/studio/content?'))![0].split('?')[1]);
    expect(query.get('sort')).toBe('views'); expect(query.get('cursor')).toBe('second');
    act(() => hook.result.current.setDays(7));
    expect(mocks.navigate).toHaveBeenLastCalledWith({ search: 'sort=views' }, { replace: true });
    await waitFor(() => expect(hook.result.current.dashboard?.period?.days).toBe(7));
  });
  it('observes verified publication in an open detail before the catalog catches up', async () => {
    prepare(); mocks.pathname = '/shorts/studio/video/older-short';
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith('/studio/video/')) {
        return {
          video: {
            ...clip, id: 'older-short', publicationStatus: 'draft', publicationPending: true,
          },
        };
      }
      if (path === '/older-short/publication') {
        return {
          ...clip, id: 'older-short', publicationStatus: 'draft', publicationPending: true, publicationRequest: 'signed', publicationExecution: 'ok',
        };
      }
      return original(path, ...args);
    });
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    await act(async () => { await hook.result.current.signIn(); });
    await waitFor(() => expect(hook.result.current.studioVideo.data?.video.publicationExecution).toBe('ok'));
    expect(mocks.request.mock.calls.some(([path]) => path.endsWith('/publish'))).toBe(false);
    act(() => { mocks.actor = 'ak_other'; hook.rerender(); });
    expect(hook.result.current.studioVideo.data).toBeUndefined();
  });
  it('loads a direct detail outside the latest summary and does not fetch a library page', async () => {
    prepare(); mocks.pathname = '/shorts/studio/video/older-short';
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    await act(async () => { await hook.result.current.signIn(); });
    await waitFor(() => expect(hook.result.current.studioVideo.data?.video.id).toBe('older-short'));
    await waitFor(() => expect(hook.result.current.dashboard?.shorts).toEqual([]));
    expect(mocks.request.mock.calls.some(([path]) => path.startsWith('/studio/content'))).toBe(false);
    act(() => { mocks.actor = 'ak_other'; hook.rerender(); });
    expect(hook.result.current.dashboard).toBeUndefined();
    expect(hook.result.current.studioVideo.data).toBeUndefined();
  });
});

describe('durable upload creation', () => {
  const capability = {
    version: 1, transport: 'direct-s3-v1', format: 'original-file-v1', maxBytes: 100000000, partSize: 1048576, minDuration: 2, maxDuration: 60, creation: 'request-key-v1',
  };
  const data = () => {
    const file = new File(['video'], 'video.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: async () => new TextEncoder().encode('video').buffer }) });
    const form = new FormData(); form.set('file', file); form.set('title', 'Original'); form.set('topic', 'Art'); form.set('rights', 'true'); return form;
  };
  const connect = async () => {
    const hook = renderHook(useShorts);
    await waitFor(() => expect(hook.result.current.config).toBeDefined());
    await act(async () => { await hook.result.current.signIn(); });
    return hook;
  };
  it('persists before creation and recovers the same request after remount and a limit/format rollback', async () => {
    vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto);
    const original = mocks.request.getMockImplementation()!;
    let limits = capability; let accepted: Record<string, unknown> | undefined; let lose = true;
    const video = { ...clip, id: 'recovered', creator: 'ak_creator' };
    mocks.request.mockImplementation(async (
      path: string,
      body?: Record<string, unknown>,
      ...args: unknown[]
    ) => {
      if (path === '/config') return { ...await original(path), uploads: limits };
      if (path === '/uploads') {
        const key = Object.keys(localStorage).find((candidate) => candidate.endsWith('.creation.v1'))!;
        const pending = JSON.parse(localStorage.getItem(key)!);
        expect(body?.requestKey).toBe(pending.key);
        if (lose) { accepted = body; throw new TypeError('Response lost'); }
        expect(body).toEqual(accepted);
        return {
          id: 'recovered', requestKey: body!.requestKey, source: pending.source, parts: [0], partSize: 1048576, transport: 'direct-s3-v1', expires: 1, complete: true, status: 'ready', video,
        };
      }
      if (path === '/recovered/publication') return { ...video, publicationStatus: 'draft' };
      if (path === '/recovered/publish') return { ...video, publicationStatus: 'published' };
      return original(path, body, ...args);
    });
    const first = await connect();
    await act(async () => { await first.result.current.publishUpload(data(), 'draft'); });
    expect(first.result.current.uploadPublication?.status).toBe('error'); first.unmount();
    limits = {
      ...capability, maxBytes: 1, creation: undefined as never,
    }; lose = false;
    const second = await connect(); expect(second.result.current.uploadMaxBytes).toBe(5);
    await act(async () => { await second.result.current.publishUpload(data(), 'draft'); });
    expect(second.result.current.uploadPublication?.status).toBe('published');
    expect(mocks.request.mock.calls.filter(([path]) => path === '/uploads')).toHaveLength(2);
    expect(Object.keys(localStorage).filter((key) => key.endsWith('.creation.v1'))).toHaveLength(0);
  });
  it('does not create an upload when pending recovery cannot be saved', async () => {
    vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto);
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string, ...args: unknown[]) => (
      path === '/config' ? { ...await original(path), uploads: capability } : original(path, ...args)
    ));
    const hook = await connect();
    const write = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key.endsWith('.creation.v1')) throw new Error('Storage blocked');
      write.call(this, key, value);
    });
    try {
      await act(async () => { await hook.result.current.publishUpload(data(), 'draft'); });
      expect(hook.result.current.message).toContain('Allow browser storage');
      expect(mocks.request.mock.calls.some(([path]) => path === '/uploads')).toBe(false);
    } finally { spy.mockRestore(); }
  });
  it('does not automatically replace an expired keyed request', async () => {
    vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto);
    const original = mocks.request.getMockImplementation()!;
    const keys: unknown[] = [];
    mocks.request.mockImplementation(async (
      path: string,
      body?: Record<string, unknown>,
      ...args: unknown[]
    ) => {
      if (path === '/config') return { ...await original(path), uploads: capability };
      if (path === '/uploads') {
        keys.push(body?.requestKey);
        if (keys.length === 1) throw new TypeError('Response lost');
        throw new ShortsApiError('Expired', 410);
      }
      return original(path, body, ...args);
    });
    const hook = await connect();
    await act(async () => { await hook.result.current.publishUpload(data(), 'draft'); });
    await act(async () => { await hook.result.current.publishUpload(data(), 'draft'); });
    expect(keys).toHaveLength(2); expect(keys[0]).toBe(keys[1]);
    expect(hook.result.current.message).toContain('Submit again');
    await act(async () => { await hook.result.current.publishUpload(data(), 'draft'); });
    expect(keys).toHaveLength(3); expect(keys[2]).not.toBe(keys[0]);
  });
  it('requires the creation echo and preserves its key across deliberate retries', async () => {
    vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto);
    const original = mocks.request.getMockImplementation()!;
    const keys: unknown[] = [];
    mocks.request.mockImplementation(async (
      path: string,
      body?: Record<string, unknown>,
      ...args: unknown[]
    ) => {
      if (path === '/config') return { ...await original(path), uploads: capability };
      if (path === '/uploads') { keys.push(body?.requestKey); return { id: 'ignored-key' }; }
      return original(path, body, ...args);
    });
    const hook = await connect();
    await act(async () => { await hook.result.current.publishUpload(data(), 'draft'); });
    expect(hook.result.current.message).toContain('did not confirm upload recovery');
    await act(async () => { await hook.result.current.publishUpload(data(), 'draft'); });
    expect(keys).toHaveLength(2); expect(keys[0]).toBe(keys[1]);
    expect(mocks.request.mock.calls.some(([path]) => String(path).includes('/parts/'))).toBe(false);
    act(() => hook.result.current.resetUpload());
    await act(async () => { await hook.result.current.publishUpload(data(), 'new-draft'); });
    expect(keys[2]).not.toBe(keys[0]);
  });
});

it('keeps verified tipping available when Like sponsorship is disabled', async () => {
  mocks.pathname = '/shorts';
  const original = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (path, ...args) => {
    const response = await original(path, ...args);
    return path === '/config' ? { ...response, tipping: true, likeSponsorship: { enabled: false } } : response;
  });
  const hook = renderHook(useShorts);
  await waitFor(() => expect(hook.result.current.tipRelease?.contract).toBe('ct_test'));
  expect(hook.result.current.paymentRelease).toBeUndefined();
});
