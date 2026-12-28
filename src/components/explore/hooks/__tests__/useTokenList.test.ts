import { act, renderHook, waitFor } from '@testing-library/react';
import {
  afterEach, expect, it, vi,
} from 'vitest';
import { useTokenList } from '../useTokenList';

afterEach(() => vi.unstubAllGlobals());

it('preserves nested market data across pages, search and sort changes', async () => {
  const token = {
    symbol: 'AAA',
    name: 'Alpha',
    address: 'ct_alpha',
    pairs_count: 8,
    price: { ae: 1.5 },
    summary: { change: { '7d': { volume: { ae: 42 } } } },
  };
  const calls: URLSearchParams[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const { searchParams } = new URL(input, 'http://localhost');
    calls.push(searchParams);
    const items = searchParams.get('page') === '1' ? [token] : [{ symbol: 'BBB' }];
    return Response.json({ items, meta: { totalPages: 2 } });
  });
  const { result } = renderHook(useTokenList);
  await waitFor(() => expect(result.current.tokens).toHaveLength(2));
  expect(calls[0].get('order_by')).toBe('pairs_count');
  expect(calls[0].get('order_direction')).toBe('DESC');
  act(() => result.current.setSearch(' ALPHA '));
  expect(result.current.tokens).toEqual([token]);
  expect(calls).toHaveLength(2);

  act(() => result.current.toggleSort('7dvolume'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(calls.at(-1)?.get('order_by')).toBe('7dvolume');
  expect(calls.at(-1)?.get('order_direction')).toBe('DESC');
  act(() => result.current.toggleSort('7dvolume'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(calls.at(-1)?.get('order_direction')).toBe('ASC');
  expect(result.current.tokens).toEqual([token]);
});

it('distinguishes a failed request from an empty token list and can retry', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ items: [] })));
  const { result } = renderHook(useTokenList);
  await waitFor(() => expect(result.current.error).toBeTruthy());
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.error).toBeNull();
  expect(result.current.tokens).toEqual([]);
});
