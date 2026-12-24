import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  beforeEach, expect, it, vi,
} from 'vitest';
import { AccountChangedError } from '@/utils/pinSigner';
import { useRoomMute } from '../useRoomMute';

const api = vi.fn();
const signMessage = vi.fn();
const notifyError = vi.fn();
vi.mock('@/hooks', () => ({ useAeSdk: () => ({ activeAccount: 'ak_member', signMessage }) }));
vi.mock('@/features/transaction-notification', () => ({
  useTransactionNotification: () => ({ notifyError }),
}));

beforeEach(() => {
  vi.stubGlobal('fetch', api);
  signMessage.mockResolvedValue('signature');
  api.mockImplementation(async (url: string, init: RequestInit) => {
    if (String(url).includes('/challenge')) return Response.json({ nonce: 'n1', expiresAt: '' });
    return Response.json(init.method === 'POST' ? { muted: true, mute_all: false } : { muted: false, mute_all: false });
  });
});

const mute = async () => {
  const client = new QueryClient();
  const { result } = renderHook(() => useRoomMute('ct_sale'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  act(() => result.current.setMuted(true));
  return result;
};

it('mutes the room with the signature of the account the message names', async () => {
  const result = await mute();
  await waitFor(() => expect(result.current.muted).toBe(true));

  expect(signMessage).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('ak_member'), 'ak_member');
  expect(JSON.parse(api.mock.lastCall![1].body)).toEqual({
    address: 'ak_member', nonce: 'n1', signature: 'signature', muted: true,
  });
});

it('says why nothing was sent when the wallet refuses to sign', async () => {
  const refusal = new AccountChangedError();
  signMessage.mockRejectedValue(refusal);
  const result = await mute();

  await waitFor(() => expect(notifyError).toHaveBeenCalledWith(refusal.message));
  expect(result.current.muted).toBe(false);
});
