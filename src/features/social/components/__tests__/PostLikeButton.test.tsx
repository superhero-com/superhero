import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider, createStore } from 'jotai';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import {
  clearPendingTransactions, recheckPendingTransactions, trackPendingTransaction,
} from '@/features/pending-transactions/store';
import PostLikeButton from '../PostLikeButton';
import { TimelineLikeSync } from '../TimelineLikeSync';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  observe: vi.fn(),
  connect: vi.fn(),
  notification: {
    notificationState: { status: 'idle' },
    notifyPending: vi.fn(),
    notifyConfirmed: vi.fn(),
    notifyError: vi.fn(),
  },
}));
vi.mock('@/config', () => ({
  API_BASE_URL: 'api',
  CONFIG: { NETWORK: 'ae_uat', TIMELINE_LIKES_CONTRACT: 'ct_likes', NODE_URL: 'http://127.0.0.1' },
}));
vi.mock('@/hooks/useModal', () => ({ useModal: () => ({ openModal: mocks.connect }) }));
vi.mock('@/hooks/useAeSdk', async () => {
  const { useAtomValue } = await import('jotai');
  return { useAeSdk: () => ({ activeAccount: useAtomValue(activeAccountAtom) }) };
});
vi.mock('@/features/transaction-notification', () => ({
  TxPayloadType: { TimelineLike: 'timeline_like' },
  useTransactionNotification: () => mocks.notification,
}));
vi.mock('@/libs/sentTransaction', () => ({ observeTransaction: mocks.observe }));
vi.mock('@/api/timelineLikes', () => ({
  readPostLike: mocks.read,
  validTimelineId: (id: string) => id === '42_v3',
  timelinePostKey: (id: string, wallet?: string) => ['timeline-likes', id, wallet],
}));

function setup(wallet?: string) {
  const store = createStore();
  store.set(activeAccountAtom, wallet);
  const client = new QueryClient();
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <TimelineLikeSync />
        <PostLikeButton postId="42_v3" />
        <PostLikeButton postId="token-created:42" />
      </QueryClientProvider>
    </Provider>,
  );
  return store;
}

const sent = () => act(() => {
  trackPendingTransaction({
    kind: 'timeline_like',
    account: 'ak_viewer',
    txHash: 'th_sent',
    meta: {
      network: 'ae_uat', contract: 'ct_likes', api: 'api', postId: '42_v3', action: 'like',
    },
  });
});

describe('post like button', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.read.mockResolvedValue({ id: '42_v3', count: 7, liked: false });
    mocks.observe.mockResolvedValue({ state: 'pending' });
  });
  afterEach(() => { clearPendingTransactions(); });

  it('shows a public count, offers connection and excludes synthetic cards', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button'));
    expect(mocks.connect).toHaveBeenCalledWith({ name: 'connect-wallet' });
    expect(mocks.read).toHaveBeenCalledOnce();
  });

  it('waits for execution, overlays a confirmed like once and rolls back on reorg', async () => {
    const store = setup('ak_viewer');
    const button = await screen.findByRole('button');
    sent();
    expect(button.textContent).toBe('7');
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(mocks.notification.notifyConfirmed).not.toHaveBeenCalled();
    mocks.observe.mockResolvedValue({ state: 'confirmed' });
    act(() => recheckPendingTransactions());
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'));
    expect(button.textContent).toBe('8');
    expect(mocks.notification.notifyConfirmed).toHaveBeenCalledOnce();
    mocks.observe.mockResolvedValue({ state: 'pending' });
    act(() => recheckPendingTransactions());
    await waitFor(() => expect(button.textContent).toBe('7'));
    act(() => { store.set(activeAccountAtom, 'ak_second'); });
    expect((await screen.findByRole('button')).hasAttribute('disabled')).toBe(false);
  });

  it('a mined revert clears the wait, preserves the count and reports failure', async () => {
    setup('ak_viewer');
    const button = await screen.findByRole('button');
    mocks.observe.mockResolvedValue({ state: 'reverted' });
    sent();
    await waitFor(() => expect(mocks.notification.notifyError).toHaveBeenCalledOnce());
    expect(mocks.notification.notifyConfirmed).not.toHaveBeenCalled();
    expect(button.textContent).toBe('7');
    expect(button.hasAttribute('disabled')).toBe(false);
  });
});
