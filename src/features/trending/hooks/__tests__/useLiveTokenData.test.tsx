import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { TokenDto } from '@/api/generated';
import WebSocketClient from '@/libs/WebSocketClient';
import { useLiveTokenData } from '../useLiveTokenData';

vi.mock('@/libs/WebSocketClient', () => ({
  default: { subscribeForTokenUpdates: vi.fn() },
}));

type Receive = (payload: { data: Partial<TokenDto> }) => void;

const token = {
  network_id: 'ae_mainnet',
  sale_address: 'ct_sale',
  address: 'ct_token',
  name: 'MOON-TOKEN',
  symbol: 'MOON',
  total_supply: '100',
  price: '1',
  holders_count: 5,
} as TokenDto;
const other = {
  ...token, sale_address: 'ct_other', address: 'ct_other_token', name: 'STAR-TOKEN', symbol: 'STAR', total_supply: '500',
};
const key = (lookup: string) => ['TokensService.findByAddress', lookup];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

describe('useLiveTokenData', () => {
  let client: QueryClient;
  let listeners: Map<string, Receive>;

  beforeEach(() => {
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    listeners = new Map();
    vi.mocked(WebSocketClient.subscribeForTokenUpdates).mockReset();
    vi.mocked(WebSocketClient.subscribeForTokenUpdates).mockImplementation((address, callback) => {
      listeners.set(address, callback);
      return () => { listeners.delete(address); };
    });
  });

  const Wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  function emit(sale: string, patch: Partial<TokenDto>) {
    act(() => listeners.get(sale)?.({ data: patch }));
  }

  it('cancels REST snapshots superseded by a push across the token aliases', async () => {
    const lookups = ['moon', token.symbol, token.sale_address];
    lookups.forEach((lookup) => client.setQueryData(key(lookup), token));
    client.setQueryData(key(other.sale_address), other);
    const { result, unmount } = renderHook(() => {
      const { data } = useQuery<TokenDto>({ queryKey: key('moon'), queryFn: async () => token });
      return useLiveTokenData({ token: data, lookup: 'moon' });
    }, { wrapper: Wrapper });

    const response = deferred<TokenDto>();
    const unrelated = deferred<TokenDto>();
    const holders = deferred<unknown>();
    const holdersKey = ['TokensService.getHolders', token.sale_address];
    client.setQueryDefaults(holdersKey, { queryFn: () => holders.promise });
    client.setQueryData(holdersKey, []);
    const requestSignals: AbortSignal[] = [];
    let competingRequests: Promise<unknown>[] = [];
    act(() => {
      competingRequests = lookups.map((lookup) => client.fetchQuery({
        queryKey: key(lookup),
        queryFn: ({ signal }) => {
          requestSignals.push(signal);
          return response.promise;
        },
        staleTime: 0,
      }).catch((error: unknown) => error));
      competingRequests.push(client.fetchQuery({
        queryKey: key(other.sale_address), queryFn: () => unrelated.promise, staleTime: 0,
      }));
    });

    emit(token.sale_address, { total_supply: '200' });
    emit(token.sale_address, { price: '2' });
    expect(lookups.map((lookup) => client.getQueryData<TokenDto>(key(lookup))?.total_supply))
      .toEqual(['200', '200', '200']);
    await act(async () => {
      response.resolve(token);
      unrelated.resolve({ ...other, total_supply: '600' });
      await Promise.all(competingRequests);
    });

    expect(requestSignals).toHaveLength(3);
    expect(requestSignals.every((signal) => signal.aborted)).toBe(true);
    lookups.forEach((lookup) => {
      expect(client.getQueryData(key(lookup))).toMatchObject({
        total_supply: '200', price: '2', holders_count: 5,
      });
    });
    expect(client.getQueryData(key(other.sale_address))).toMatchObject({ total_supply: '600' });
    expect(result.current.tokenData).toMatchObject({ total_supply: '200', price: '2' });

    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_000);
    try {
      await act(async () => {
        await client.fetchQuery({
          queryKey: key(token.sale_address),
          queryFn: async () => ({
            ...token, total_supply: '150', price: '1.5', holders_count: 6,
          }),
          staleTime: 0,
        });
      });
    } finally {
      now.mockRestore();
    }
    lookups.forEach((lookup) => {
      expect(client.getQueryData(key(lookup))).toMatchObject({
        total_supply: '150', price: '1.5', holders_count: 6,
      });
    });
    await waitFor(() => expect(result.current.tokenData).toMatchObject({ total_supply: '150' }));
    unmount();
    await act(async () => {
      holders.resolve([]);
      await holders.promise;
    });
  });

  it('preserves pushed fields when the post-push refetch returns a cached snapshot', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const response = deferred<TokenDto>();
    const fetchToken = vi.fn(() => response.promise);
    client.setQueryData(key('moon'), token);
    client.setQueryData(key(token.name.toLowerCase()), other);
    const { result } = renderHook(() => {
      const { data } = useQuery<TokenDto>({ queryKey: key('moon'), queryFn: fetchToken });
      return useLiveTokenData({ token: data, lookup: 'moon' });
    }, { wrapper: Wrapper });

    try {
      emit(token.sale_address, { total_supply: '200', price: '2' });
      await waitFor(() => expect(fetchToken).toHaveBeenCalledTimes(1));

      now.mockReturnValue(14_000);
      await act(async () => {
        response.resolve({ ...token, holders_count: 6 });
        await response.promise;
      });

      expect(result.current.tokenData).toMatchObject({
        total_supply: '200', price: '2', holders_count: 6,
      });
      ['moon', token.symbol, token.sale_address, token.name, token.address].forEach((lookup) => {
        expect(client.getQueryData(key(lookup))).toMatchObject({
          total_supply: '200', price: '2', holders_count: 6,
        });
      });
      expect(client.getQueryData(key(token.name.toLowerCase()))).toEqual(other);
    } finally {
      now.mockRestore();
    }
  });

  it('starts after delayed initial loading and drops the previous token on navigation', () => {
    const { result, rerender } = renderHook(
      ({ data, lookup }: { data?: TokenDto; lookup: string }) => (
        useLiveTokenData({ token: data, lookup })
      ),
      { wrapper: Wrapper, initialProps: { data: undefined, lookup: 'moon' } },
    );
    expect(result.current.tokenData).toBeUndefined();
    expect(listeners.size).toBe(0);

    rerender({ data: token, lookup: 'moon' });
    const oldListener = listeners.get(token.sale_address);
    emit(token.sale_address, { total_supply: '90' });
    expect(result.current.tokenData).toMatchObject({ total_supply: '90' });

    rerender({ data: undefined, lookup: 'star' });
    expect(result.current.tokenData).toBeUndefined();
    rerender({ data: other, lookup: 'star' });
    act(() => oldListener?.({ data: { total_supply: '400' } }));
    expect(result.current.tokenData).toMatchObject({ total_supply: '500', symbol: 'STAR' });
    expect(client.getQueryData(key('moon'))).toMatchObject({ total_supply: '90' });
  });

  it('keeps a push when a REST result has resolved but has yet to enter the cache', async () => {
    client.setQueryData(key('moon'), token);
    const { result } = renderHook(() => useLiveTokenData({ token, lookup: 'moon' }), {
      wrapper: Wrapper,
    });
    const response = deferred<TokenDto>();
    const request = client.fetchQuery({
      queryKey: key('moon'), queryFn: () => response.promise, staleTime: 0,
    });

    await act(async () => {
      response.resolve(token);
      queueMicrotask(() => listeners.get(token.sale_address)?.({ data: { total_supply: '200' } }));
      await request;
    });

    expect(result.current.tokenData).toMatchObject({ total_supply: '200' });
    expect(client.getQueryData(key(token.sale_address))).toMatchObject({ total_supply: '200' });
  });

  it('keeps the later request’s response when two aliases resolve out of order', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    client.setQueryData(key('moon'), token);
    const { result } = renderHook(() => useLiveTokenData({ token, lookup: 'moon' }), {
      wrapper: Wrapper,
    });
    const earlier = deferred<TokenDto>();
    const later = deferred<TokenDto>();
    const requests: Promise<unknown>[] = [];

    try {
      act(() => {
        requests.push(client.fetchQuery({
          queryKey: key('moon'), queryFn: () => earlier.promise, staleTime: 0,
        }));
      });
      now.mockReturnValue(2_000);
      act(() => {
        requests.push(client.fetchQuery({
          queryKey: key(token.sale_address), queryFn: () => later.promise, staleTime: 0,
        }));
      });
      await act(async () => {
        later.resolve({ ...token, total_supply: '300' });
        await requests[1];
      });
      await act(async () => {
        earlier.resolve({ ...token, total_supply: '200' });
        await requests[0];
      });
    } finally {
      now.mockRestore();
    }

    expect(result.current.tokenData).toMatchObject({ total_supply: '300' });
    ['moon', token.symbol, token.sale_address].forEach((lookup) => {
      expect(client.getQueryData(key(lookup))).toMatchObject({ total_supply: '300' });
    });
  });

  it('throttles rankings and holders refreshes per sale', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    const refetch = vi.spyOn(client, 'refetchQueries');
    const { rerender } = renderHook((data) => useLiveTokenData({ token: data }), {
      wrapper: Wrapper, initialProps: token,
    });

    try {
      emit(token.sale_address, { total_supply: '90' });
      emit(token.sale_address, { total_supply: '80' });
      rerender(other);
      emit(other.sale_address, { total_supply: '600' });
      rerender(token);
      now.mockReturnValue(15_000);
      emit(token.sale_address, { total_supply: '70' });
      await act(async () => {});

      expect(refetch.mock.calls.filter(([filters]) => (
        filters?.queryKey?.[0] === 'TokensService.listTokenRankings'
      ))).toEqual([token, other, token].map(({ sale_address: saleAddress }) => [
        { queryKey: ['TokensService.listTokenRankings', saleAddress] },
      ]));
      expect(refetch.mock.calls.filter(([filters]) => (
        filters?.queryKey?.[0] === 'TokensService.getHolders'
      ))).toEqual([token, other, token].map(({ sale_address: saleAddress }) => [
        { queryKey: ['TokensService.getHolders', saleAddress] },
      ]));
    } finally {
      now.mockRestore();
    }
  });
});
