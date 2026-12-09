import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { TokenDto } from '@/api/generated';
import { useLiveTokenData } from '../useLiveTokenData';

const { subscribe } = vi.hoisted(() => ({ subscribe: vi.fn<(_address: string, _callback: (data: unknown) => void) => () => void>(() => vi.fn()) }));
vi.mock('@/libs/WebSocketClient', () => ({ default: { subscribeForTokenUpdates: subscribe } }));

describe('live token supply', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([undefined, null])('waits safely for token data when the initial query value is %s', (initialValue) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(({ value }: { value: TokenDto | null | undefined }) => useLiveTokenData({ token: value }), {
      wrapper, initialProps: { value: initialValue as TokenDto | null | undefined },
    });
    expect(result.current.tokenData).toBe(initialValue);
    expect(subscribe).not.toHaveBeenCalled();

    const token = { sale_address: 'ct_sale', symbol: 'ONE', total_supply: '100' } as TokenDto;
    rerender({ value: token });
    expect(result.current.tokenData).toEqual(token);
    expect(subscribe).toHaveBeenCalledOnce();

    const push = subscribe.mock.calls[0][1];
    act(() => push({ data: { total_supply: '200' } }));
    expect(result.current.tokenData?.total_supply).toBe('200');
    rerender({ value: undefined });
    act(() => push({ data: { total_supply: '999' } }));
    expect(result.current.tokenData).toBeUndefined();
  });

  it('accepts later REST supply, retains partial pushes, and ignores a departed token subscription', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const token = { sale_address: 'ct_sale', symbol: 'ONE', total_supply: '0' } as TokenDto;
    const { result, rerender } = renderHook(({ value }) => useLiveTokenData({ token: value }), {
      wrapper, initialProps: { value: token },
    });
    const push = subscribe.mock.calls.at(-1)?.[1] as unknown as (data: unknown) => void;
    act(() => push({ data: { total_supply: '100' } }));
    expect(result.current.tokenData?.total_supply).toBe('100');
    act(() => push({ data: { holders_count: 2 } }));
    expect(result.current.tokenData).toMatchObject({ total_supply: '100', holders_count: 2 });
    rerender({ value: { ...token, total_supply: '200' } });
    expect(result.current.tokenData?.total_supply).toBe('200');
    const other = {
      ...token, sale_address: 'ct_other', symbol: 'TWO', total_supply: '300',
    };
    rerender({ value: other });
    act(() => push({ data: { total_supply: '999' } }));
    expect(result.current.tokenData).toEqual(other);
  });
});
