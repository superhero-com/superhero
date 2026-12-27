import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import {
  beforeEach, expect, it, vi,
} from 'vitest';
import { useLatestTransactions } from '../useLatestTransactions';

const api = vi.hoisted(() => ({ list: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() }));
vi.mock('@/api/generated/services/TransactionsService', () => ({
  TransactionsService: { listTransactions: api.list },
}));
vi.mock('@/libs/WebSocketClient', () => ({
  default: { subscribeForTransactions: api.subscribe },
}));

const token = { name: 'MUSIC', sale_address: 'ct_music' };
const trade = {
  tx_hash: 'th_trade', tx_type: 'buy', account: 'ak_1', token,
};
const live = {
  token,
  data: {
    address: 'ak_2', tx_type: 'buy', tx_hash: 'th_live', unit_price: { ae: 2 },
  },
};
const setup = () => {
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(useLatestTransactions, { wrapper });
};
beforeEach(() => {
  vi.clearAllMocks();
  api.subscribe.mockReturnValue(api.unsubscribe);
});

it.each([
  { response: { items: [trade] } },
  { response: [trade] },
])('normalizes the initial history and live events in the same list', async ({ response }) => {
  api.list.mockResolvedValue(response);
  const { result, unmount } = setup();
  await waitFor(() => expect(result.current.latestTransactions).toHaveLength(1));
  expect(api.list).toHaveBeenCalledWith({ limit: 50, page: 1, includes: 'token' });
  act(() => api.subscribe.mock.calls[0][0](live));
  expect(result.current.latestTransactions).toMatchObject([
    { address: 'ak_2', price_data: { ae: 2 }, token },
    { address: 'ak_1', token },
  ]);
  unmount();
  expect(api.unsubscribe).toHaveBeenCalledOnce();
});

it('keeps live trades working when the first request fails', async () => {
  api.list.mockRejectedValue(new Error('Offline'));
  const { result } = setup();
  await act(async () => api.subscribe.mock.calls[0][0](live));
  expect(result.current.latestTransactions).toMatchObject([{ address: 'ak_2', token }]);
});
