import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InvalidTxError } from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import {
  useSocialGraph, useSocialGraphCounts, graphCountsKey, relationshipKey,
} from '../useSocialGraph';
import { createSigningSdk, requestSignature } from '../../__tests__/helpers/signingSdk';
import { ApiError } from '../../api/generated';
import { UNLOCK_CANCELLED } from '../../features/wallet/unlock-broker';
import { changeLanguage } from '../../i18n';

const mockGetConfig = vi.fn();
const mockGetRelationship = vi.fn();
const mockPrecheck = vi.fn();
const mockInitialize = vi.fn();
const mockNetwork = vi.fn();
const mockCounts = vi.fn();
let activeAccount = 'ak_viewer';
let wallet: ReturnType<typeof createSigningSdk>;
const socket = vi.hoisted(() => ({
  updates: new Set<(event: any) => void>(),
  connections: new Set<() => void>(),
}));
vi.mock('../../libs/WebSocketClient', () => ({
  default: {
    subscribeForSocialGraphUpdates: (fn: any) => {
      socket.updates.add(fn);
      return () => socket.updates.delete(fn);
    },
    subscribeForConnection: (fn: any) => {
      socket.connections.add(fn);
      return () => socket.connections.delete(fn);
    },
  },
}));
const notifications = vi.hoisted(() => ({
  notifySubmitted: vi.fn(),
  notifyConfirmed: vi.fn(),
  notifyError: vi.fn(),
  dismissNotification: vi.fn(),
}));
vi.mock('../../features/transaction-notification', () => ({
  useTransactionNotification: () => notifications,
  TxPayloadType: { SocialGraph: 'social_graph' },
}));
vi.mock('../../api/socialGraphPolicy', async (original) => ({
  ...await original<typeof import('../../api/socialGraphPolicy')>(),
  getCurrentSocialGraphConfig: (...args: any[]) => mockGetConfig(...args),
  getSocialGraphCounts: (...args: any[]) => mockCounts(...args),
}));
vi.mock('../../config', () => ({ CONFIG: { NETWORK: 'ae_mainnet' } }));
const contractMethods = {
  follow: vi.fn(),
  unfollow: vi.fn(),
  block: vi.fn(),
  unblock: vi.fn(),
};

vi.mock('../../api/generated', async (original) => ({
  ...await original<typeof import('../../api/generated')>(),
  SocialGraphService: {
    getSocialGraphConfig: (...args: any[]) => mockGetConfig(...args),
    getSocialGraphRelationship: (...args: any[]) => mockGetRelationship(...args),
    precheckSocialGraphAction: (...args: any[]) => mockPrecheck(...args),
  },
}));

vi.mock('@aeternity/aepp-sdk', async (original) => ({
  ...await original<typeof import('@aeternity/aepp-sdk')>(),
  Contract: { initialize: (...args: any[]) => mockInitialize(...args) },
}));

vi.mock('../useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount,
    isActiveAccount: (address: string) => address === activeAccount,
    sdk: Object.assign(wallet.sdk, {
      getNodeInfo: async () => ({ nodeNetworkId: await mockNetwork() }),
    }),
    aeSdk: { getContext: () => { throw new Error('Wrong wallet SDK'); } },
  }),
}));

vi.mock('../useWalletConnect', () => ({
  useWalletConnect: () => ({ connectWallet: vi.fn(), walletConnected: true }),
}));

const nearby = vi.hoisted(() => ({ action: vi.fn(), confirm: vi.fn() }));
vi.mock('../../features/proximity/revocations', () => ({
  nearbySocialAction: (...args: unknown[]) => nearby.action(...args),
}));

const RELATIONSHIP_KEY = relationshipKey('ak_viewer', 'ak_target', 'ct_social');
const NOT_FOLLOWING = {
  a_follows_b: false, b_follows_a: false, a_blocked_b: false, b_blocked_a: false,
};

function precheckApiError(status: number, code: string) {
  const url = '/api/social-graph/precheck';
  return new ApiError({ method: 'POST', url }, {
    url, ok: false, status, statusText: '', body: { error: code, message: code },
  }, code);
}

function insufficientBalanceError(aettos: string) {
  return new InvalidTxError('Transaction verification failed', [{
    key: 'InsufficientBalance',
    message: `Account balance ${aettos} is not enough to execute the transaction that costs 25193568270000000`,
    checkedKeys: ['fee', 'gasLimit', 'gasPrice'],
  }], 'tx_signed');
}

function renderSocialGraph() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const view = renderHook(({ targetAddress }) => useSocialGraph(targetAddress), {
    wrapper,
    initialProps: { targetAddress: 'ak_target' },
  });
  return { ...view, queryClient };
}

describe('useSocialGraph — a confirmed write is not undone by a lagging index', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    activeAccount = 'ak_viewer';
    wallet = createSigningSdk('ak_viewer');
    await changeLanguage('en');
    mockGetConfig.mockResolvedValue({
      contract_address: 'ct_social', network_id: 'ae_mainnet', frozen: false, importing: false,
    });
    mockNetwork.mockResolvedValue('ae_mainnet');
    mockPrecheck.mockResolvedValue({ ok: true });
    mockInitialize.mockResolvedValue(contractMethods);
    Object.values(contractMethods).forEach((fn) => fn.mockResolvedValue(undefined));
    // The relationship route is served uncached from the index, which has not
    // necessarily seen the transaction yet — so it keeps answering with the
    // pre-write pair for a while after the write lands.
    mockGetRelationship.mockResolvedValue(NOT_FOLLOWING);
  });

  it('keeps the follow shown after a successful write instead of refetching stale truth', async () => {
    const { result, queryClient } = renderSocialGraph();

    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    expect(result.current.isFollowing).toBe(false);
    expect(mockGetRelationship).toHaveBeenCalledTimes(1);

    await act(async () => { await result.current.follow(); });

    expect(contractMethods.follow).toHaveBeenCalledWith('ak_target');
    expect(mockInitialize).toHaveBeenCalledWith(expect.objectContaining({
      onAccount: expect.objectContaining({ address: 'ak_viewer' }),
      checkBalanceBeforeSigning: true,
    }));
    expect(mockGetConfig).toHaveBeenCalledTimes(2);
    expect(notifications.notifySubmitted).toHaveBeenCalledWith(expect.objectContaining({ action: 'follow' }));
    expect(notifications.notifyConfirmed).toHaveBeenCalled();
    expect(result.current.isFollowing).toBe(true);
    expect(result.current.error).toBeNull();

    // The point of the test: a refetch here would answer NOT_FOLLOWING and snap
    // the button back, so the write must not trigger one.
    expect(mockGetRelationship).toHaveBeenCalledTimes(1);

    // Still marked stale, so the next remount or focus reconverges on chain truth.
    expect(queryClient.getQueryState(RELATIONSHIP_KEY)?.isInvalidated).toBe(true);
  });

  it('signs nothing when the wallet switches during the checks', async () => {
    mockPrecheck.mockImplementation(async () => { wallet.switchTo('ak_other'); return { ok: true }; });
    mockInitialize.mockImplementation(async (context) => ({
      ...contractMethods, follow: () => requestSignature({ getContext: () => context }),
    }));
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));

    await act(async () => { await result.current.follow(); });

    expect(wallet.prompts).toEqual([]);
    expect(result.current.isFollowing).toBe(false);
    expect(result.current.error?.message).toMatch(/^Your wallet is using another account/);
  });

  it('re-reads the relationship when the chain rejects the write', async () => {
    // A stale-state race classifies as silent: there the refetch is the fix, not
    // the bug, because the displayed state is what was wrong.
    contractMethods.follow.mockRejectedValueOnce(new Error('aborted with: ALREADY_FOLLOWING'));
    const { result } = renderSocialGraph();

    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    await act(async () => { await result.current.follow(); });

    await waitFor(() => expect(mockGetRelationship).toHaveBeenCalledTimes(2));
    expect(result.current.isFollowing).toBe(false);
    expect(result.current.error).toBeNull();
  });
  it('refuses to sign after contract cutover and refreshes the cached identity', async () => {
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    mockGetConfig.mockResolvedValue({
      contract_address: 'ct_replacement', network_id: 'ae_mainnet', frozen: false, importing: false,
    });
    await act(async () => { await result.current.follow(); });
    expect(mockInitialize).not.toHaveBeenCalled();
    expect(mockPrecheck).not.toHaveBeenCalled();
    expect(result.current.error?.message).toBe('The social contract changed. Please review the refreshed profile and try again.');
  });

  it.each([
    ['FROZEN', { frozen: true }, 'ae_mainnet', 'This contract is frozen for migration. Please wait for the service to switch contracts.'],
    ['IMPORTING', { importing: true }, 'ae_mainnet', 'This contract is still importing its social graph. Please try again later.'],
    ['WRONG_NETWORK', {}, 'ae_uat', 'Your wallet network does not match the social contract.'],
  ])('refuses %s before opening a signing prompt', async (_, changed, network, message) => {
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    mockGetConfig.mockResolvedValue({
      contract_address: 'ct_social', network_id: 'ae_mainnet', frozen: false, importing: false, ...changed,
    });
    mockNetwork.mockResolvedValue(network);
    await act(async () => { await result.current.follow(); });
    expect(mockInitialize).not.toHaveBeenCalled();
    expect(notifications.notifySubmitted).not.toHaveBeenCalled();
    expect(result.current.error?.message).toBe(message);
  });

  it('does not sign or change counts when the precheck cannot be reached', async () => {
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    mockPrecheck.mockRejectedValue(new Error('Social graph is unavailable. Please try again.'));
    await act(async () => { await result.current.follow(); });
    expect(mockInitialize).not.toHaveBeenCalled();
    expect(result.current.isFollowing).toBe(false);
    expect(result.current.error?.message).toBe('Something went wrong. Please try again.');
  });

  it('reports a network fee shortfall from the precheck without signing', async () => {
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    mockPrecheck.mockRejectedValueOnce(precheckApiError(422, 'INSUFFICIENT_NETWORK_FUNDS'));

    await act(async () => { await result.current.follow(); });

    expect(mockInitialize).not.toHaveBeenCalled();
    expect(notifications.notifySubmitted).not.toHaveBeenCalled();
    expect(result.current.error?.message).toBe('Add AE to cover the network fee.');
  });

  it('keeps the contract minimum message when the precheck rejects a low balance', async () => {
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    mockPrecheck.mockRejectedValueOnce(precheckApiError(409, 'LOW_BALANCE'));
    await act(async () => { await result.current.follow(); });
    expect(mockInitialize).not.toHaveBeenCalled();
    expect(notifications.notifySubmitted).not.toHaveBeenCalled();
    expect(result.current.error?.message).toBe('Your balance is below the current minimum required to follow.');
  });

  it.each([
    ['10001900000000000', '0.01'],
    ['1', '<0.0001'],
  ])('shows the network fee and balance when SDK validation rejects %s aettos', async (aettos, balance) => {
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    contractMethods.follow.mockRejectedValueOnce(insufficientBalanceError(aettos));
    await act(async () => { await result.current.follow(); });
    const message = `Network fee up to 0.0252 AE. Balance ${balance} AE. Add AE to continue.`;
    expect(result.current.isFollowing).toBe(false);
    expect(result.current.error?.message).toBe(message);
    expect(notifications.notifyError).toHaveBeenCalledWith('Add AE to cover the network fee.', {
      type: 'social_graph', action: 'follow', targetAddress: 'ak_target',
    });
  });

  it.each(['viewer', 'target'])('hides a fee and balance error after switching the %s', async (changed) => {
    const { result, rerender } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    contractMethods.follow.mockRejectedValueOnce(insufficientBalanceError('10001900000000000'));

    await act(async () => { await result.current.follow(); });
    expect(result.current.error?.message).toBe('Network fee up to 0.0252 AE. Balance 0.01 AE. Add AE to continue.');

    if (changed === 'viewer') activeAccount = 'ak_other_viewer';
    rerender({ targetAddress: changed === 'target' ? 'ak_other_target' : 'ak_target' });

    expect(result.current.error).toBeNull();
  });

  it.each([UNLOCK_CANCELLED, 'Transaction cancelled'])('dismisses feedback when signing rejects with %s', async (message) => {
    const { result } = renderSocialGraph();
    await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
    contractMethods.follow.mockRejectedValueOnce(new Error(message));
    await act(async () => { await result.current.follow(); });
    expect(result.current.isFollowing).toBe(false);
    expect(result.current.pendingAction).toBeNull();
    expect(result.current.error).toBeNull();
    expect(notifications.notifyConfirmed).not.toHaveBeenCalled();
    expect(notifications.notifyError).not.toHaveBeenCalled();
    expect(notifications.dismissNotification).toHaveBeenCalledOnce();
  });

  it('keeps count loading active through configuration and count retrieval', async () => {
    let resolveConfig!: (value: any) => void;
    let resolveCounts!: (value: any) => void;
    mockGetConfig.mockReturnValue(new Promise((resolve) => { resolveConfig = resolve; }));
    mockCounts.mockReturnValue(new Promise((resolve) => { resolveCounts = resolve; }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useSocialGraphCounts('ak_target'), { wrapper });
    expect(result.current.countsStatus).toBe('loading');
    expect(mockCounts).not.toHaveBeenCalled();
    await act(async () => resolveConfig({ contract_address: 'ct_social', network_id: 'ae_mainnet' }));
    await waitFor(() => expect(mockCounts).toHaveBeenCalledOnce());
    expect(result.current.countsStatus).toBe('loading');
    await act(async () => resolveCounts({ followers: 1, following: 0 }));
    await waitFor(() => expect(result.current.countsStatus).toBe('ready'));
    unmount(); client.clear();
  });

  it.each(['configuration', 'counts'])('exposes a %s failure and can retry without reloading the page', async (failure) => {
    mockCounts.mockResolvedValue({ followers: 1, following: 0 });
    const failing = failure === 'configuration' ? mockGetConfig : mockCounts;
    failing.mockRejectedValue(new Error('Temporarily unavailable'));
    const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useSocialGraphCounts('ak_target'), { wrapper });
    await waitFor(() => expect(result.current.countsStatus).toBe('error'));
    if (failure === 'configuration') expect(mockCounts).not.toHaveBeenCalled();
    mockGetConfig.mockResolvedValue({ contract_address: 'ct_social', network_id: 'ae_mainnet' });
    mockCounts.mockResolvedValue({ followers: 1, following: 0 });
    await act(async () => { await result.current.retryCounts(); });
    await waitFor(() => expect(result.current.countsStatus).toBe('ready'));
    expect(result.current.data?.followers).toBe(1);
    unmount(); client.clear();
  });

  it('uses projected counts without double incrementing a push that precedes wallet confirmation', async () => {
    mockCounts.mockResolvedValue({
      followers: 1, following: 0, stateHeight: 20, generation: '1',
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => ({ action: useSocialGraph('ak_target'), counts: useSocialGraphCounts('ak_target') }), { wrapper });
    await waitFor(() => expect(result.current.counts.data?.followers).toBe(1));
    await waitFor(() => expect(result.current.action.relationship).toEqual(NOT_FOLLOWING));
    mockCounts.mockResolvedValue({
      followers: 2, following: 0, stateHeight: 20, generation: '1',
    });
    await act(async () => { await result.current.counts.refetch(); });
    await act(async () => { await result.current.action.follow(); });
    await waitFor(() => expect(result.current.counts.data?.followers).toBe(2));
    expect(client.getQueryData(graphCountsKey('ak_target', 'ct_social'))).toEqual({
      followers: 2, following: 0, stateHeight: 20, generation: '1',
    });
    expect(mockCounts).toHaveBeenCalledWith('ak_target', 'ae_mainnet', 'ct_social');
  });
  it('updates the visible count and button when another session unfollows via the socket', async () => {
    mockCounts.mockResolvedValue({
      followers: 1, following: 0, stateHeight: 20, generation: '1',
    });
    mockGetRelationship.mockResolvedValue({ ...NOT_FOLLOWING, a_follows_b: true });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => ({ action: useSocialGraph('ak_target'), counts: useSocialGraphCounts('ak_target') }), { wrapper });
    await waitFor(() => expect(result.current.counts.data?.followers).toBe(1));
    await waitFor(() => expect(result.current.action.isFollowing).toBe(true));
    mockCounts.mockResolvedValue({
      followers: 0, following: 0, stateHeight: 20, generation: '1',
    });
    mockGetRelationship.mockResolvedValue(NOT_FOLLOWING);
    act(() => socket.updates.forEach((fn) => fn({ network: 'ae_mainnet', contract: 'ct_social', accounts: ['ak_viewer', 'ak_target'] })));
    await waitFor(() => expect(result.current.counts.data?.followers).toBe(0));
    await waitFor(() => expect(result.current.action.isFollowing).toBe(false));
    expect(contractMethods.unfollow).not.toHaveBeenCalled();
    unmount(); client.clear();
  });

  describe('friends nearby', () => {
    beforeEach(() => {
      nearby.action.mockReturnValue(nearby.confirm);
      nearby.confirm.mockResolvedValue(undefined);
    });

    it('withdraws from a friend only once the chain confirms the unfollow', async () => {
      let signed = () => {};
      contractMethods.unfollow.mockReturnValueOnce(new Promise<void>((resolve) => {
        signed = resolve;
      }));
      const { result } = renderSocialGraph();
      await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));

      let unfollowed = Promise.resolve();
      act(() => {
        unfollowed = result.current.unfollow();
      });
      await waitFor(() => expect(contractMethods.unfollow).toHaveBeenCalled());
      expect(nearby.action).toHaveBeenCalledWith('ae_mainnet', 'ak_viewer', 'ak_target', 'unfollow');
      expect(nearby.confirm).not.toHaveBeenCalled();

      await act(async () => {
        signed();
        await unfollowed;
      });
      expect(nearby.confirm).toHaveBeenCalledOnce();
    });

    it('changes nothing for a write the chain rejected', async () => {
      contractMethods.block.mockRejectedValueOnce(new Error('Transaction cancelled'));
      const { result } = renderSocialGraph();
      await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
      await act(async () => { await result.current.block(); });
      expect(nearby.confirm).not.toHaveBeenCalled();
    });

    it('still confirms the block when friends nearby cannot store it', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      nearby.confirm.mockRejectedValue(new Error('quota exceeded'));
      const { result } = renderSocialGraph();
      await waitFor(() => expect(result.current.relationship).toEqual(NOT_FOLLOWING));
      await act(async () => { await result.current.block(); });
      expect(notifications.notifyConfirmed).toHaveBeenCalled();
      expect(result.current.error).toBeNull();
    });
  });
});
