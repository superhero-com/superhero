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
  clearPendingTransactions, listPendingTransactions, recheckPendingTransactions,
  trackPendingTransaction,
} from '@/features/pending-transactions/store';
import PostLikeButton from '../PostLikeButton';
import { TimelineLikeSync } from '../TimelineLikeSync';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  observe: vi.fn(),
  connect: vi.fn(),
  send: vi.fn(),
  sdk: {},
  notification: {
    notificationState: { status: 'idle' },
    notifySubmitted: vi.fn(),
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
  return { useAeSdk: () => ({ sdk: mocks.sdk, activeAccount: useAtomValue(activeAccountAtom) }) };
});
vi.mock('@/features/transaction-notification', () => ({
  TxPayloadType: { TimelineLike: 'timeline_like' },
  useTransactionNotification: () => mocks.notification,
}));
vi.mock('../../utils/timelineLikes', async (original) => ({
  ...await original<typeof import('../../utils/timelineLikes')>(), sendPostLike: mocks.send,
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

const track = (action: 'like' | 'unlike', txHash: string) => trackPendingTransaction({
  kind: 'timeline_like',
  account: 'ak_viewer',
  txHash,
  meta: {
    network: 'ae_uat', contract: 'ct_likes', api: 'api', postId: '42_v3', action,
  },
});
const sent = () => act(() => { track('like', 'th_sent'); });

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

  it('likes and then unlikes on click, before the API has seen either', async () => {
    mocks.send.mockImplementation(async (_sdk, _account, _post, like) => {
      track(like ? 'like' : 'unlike', like ? 'th_like' : 'th_unlike');
    });
    setup('ak_viewer');
    const button = await screen.findByRole('button', { name: 'Like post (7)' });

    fireEvent.click(button);
    await waitFor(() => expect(mocks.send).toHaveBeenCalledExactlyOnceWith(mocks.sdk, 'ak_viewer', '42_v3', true));
    expect(mocks.notification.notifySubmitted).toHaveBeenCalledOnce();
    expect(button).toBeDisabled();
    mocks.observe.mockResolvedValue({ state: 'confirmed' });
    act(() => recheckPendingTransactions());
    await waitFor(() => expect(button).toHaveAccessibleName('Unlike post (8)'));

    fireEvent.click(button);
    await waitFor(() => expect(mocks.send).toHaveBeenLastCalledWith(mocks.sdk, 'ak_viewer', '42_v3', false));
    await waitFor(() => expect(listPendingTransactions()).toEqual([]));
    expect(button).toHaveAccessibleName('Like post (7)');
    expect(button).toBeEnabled();
  });

  it('shows the pending unlike after a reload, not the like before it', async () => {
    mocks.observe.mockImplementation(async ({ hash }) => ({
      state: hash === 'th_like' ? 'confirmed' : 'pending',
    }));
    track('like', 'th_like');
    await waitFor(() => expect(listPendingTransactions()[0].step).toBe('confirmed'));
    track('unlike', 'th_unlike');

    setup('ak_viewer');

    await waitFor(() => expect(mocks.notification.notifyPending).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: '42_v3', like: false }),
    ));
    expect(mocks.notification.notifyConfirmed).not.toHaveBeenCalled();
  });

  it('says that a like was not sent and allows another try', async () => {
    mocks.send.mockRejectedValueOnce(new Error('Declined'))
      .mockImplementationOnce(async () => { track('like', 'th_like'); });
    setup('ak_viewer');
    const button = await screen.findByRole('button', { name: 'Like post (7)' });

    fireEvent.click(button);

    await waitFor(() => expect(mocks.notification.notifyError).toHaveBeenCalledOnce());
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveAccessibleName('Like post (7)');

    fireEvent.click(button);
    await waitFor(() => expect(listPendingTransactions()).toHaveLength(1));
    expect(mocks.send.mock.calls.map(([, , , like]) => like)).toEqual([true, true]);
    expect(mocks.notification.notifyError).toHaveBeenCalledOnce();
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
