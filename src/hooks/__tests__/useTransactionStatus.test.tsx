import { act, renderHook, waitFor } from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import { middlewareResponse } from '@/__tests__/helpers/fakeMiddleware';
import { CONFIG } from '@/config';
import { useTransactionStatus } from '../useTransactionStatus';

const HASH = 'th_swap';
const MIDDLEWARE_TX = `${CONFIG.MIDDLEWARE_URL.replace(/\/$/, '')}/v3/transactions/${HASH}`;
const PENDING = { confirmed: false, pending: true, failed: false };
const MINED = { pending: false, blockNumber: 100 };
const CONFIRMED = { ...MINED, confirmed: true, failed: false };
const FAILED = { ...MINED, confirmed: false, failed: true };
const UNKNOWN = { ...MINED, confirmed: false, failed: false };

/** The middleware's copy of the transaction: absent until a block holds it, as on ae_mdw. */
let indexed: { block_height: number; tx: Record<string, unknown> } | null;
let middlewareDown: boolean;
const middleware = vi.fn(async (url: string) => {
  if (middlewareDown) return middlewareResponse({ error: 'unavailable' }, url, 503);
  if (url !== MIDDLEWARE_TX || !indexed) {
    return middlewareResponse({ error: `not found: ${HASH}` }, url, 404);
  }
  return middlewareResponse({ hash: HASH, block_hash: 'mh_block', ...indexed }, url);
});

function watch(hash: string | undefined, options: Parameters<typeof useTransactionStatus>[1] = {}) {
  return renderHook(() => useTransactionStatus(hash, options));
}

const mine = (blockHeight: number, tx: Record<string, unknown> = {}) => {
  indexed = { block_height: blockHeight, tx };
};

// Shapes as mainnet's middleware serves them, trimmed to what is read.
const SPEND = { type: 'SpendTx', amount: 3000000000000000, recipient_id: 'ak_recipient' };
/** The call's outcome is merged in; null with no `result` when its call record cannot be found. */
const call = (returnType: 'ok' | 'revert' | 'error' | null) => ({
  type: 'ContractCallTx',
  function: 'swap_exact_tokens_for_tokens',
  return_type: returnType,
  ...(returnType && { result: returnType }),
});
/** Like th_2pd4bWL7RNdHatE4sEofHCh8nW6hvMeJcy9uwaPtNwaE9CM1Hm: no outcome of its own. */
const sponsored = (inner: object) => ({
  type: 'PayingForTx',
  payer_id: 'ak_payer',
  fee: 459941880000000,
  tx: { signatures: ['sg_inner'], tx: inner },
});
/** Like th_2jbNE7H3odwgyyrYG8encPfhWQnxCD1L9icy5mpRChcxiUvWc1: its auth call has an outcome. */
const fromGa = (returnType: string, inner: object) => ({
  type: 'GAMetaTx',
  ga_id: 'ak_ga',
  gas_used: 5639,
  return_type: returnType,
  tx: { signatures: [], tx: inner },
});

beforeEach(() => {
  indexed = null;
  middlewareDown = false;
  vi.stubGlobal('fetch', middleware);
});

describe('a mined transaction', () => {
  it.each([
    ['a contract call that returned ok', call('ok')],
    ['a spend, which has no call result', SPEND],
    ['a sponsored call that returned ok', sponsored(call('ok'))],
    ['a spend from a generalized account', fromGa('ok', SPEND)],
    ['a call from a generalized account that returned ok', fromGa('ok', call('ok'))],
  ])('is confirmed for %s, with its block', async (_kind, tx) => {
    mine(100, tx);
    const { result } = watch(HASH);

    await waitFor(() => expect(result.current.status).toEqual(CONFIRMED));
    expect(middleware).toHaveBeenCalledWith(MIDDLEWARE_TX);
  });

  it.each([
    ['a call that reverted', call('revert')],
    ['a call that ran out of gas', call('error')],
    ['a sponsored call that reverted', sponsored(call('revert'))],
    ['a generalized account whose authorization failed', fromGa('error', SPEND)],
    ['a call from a generalized account that reverted', fromGa('ok', call('revert'))],
  ])('has failed, and is never confirmed, for %s', async (_kind, tx) => {
    mine(100, tx);
    const { result } = watch(HASH);
    await waitFor(() => expect(result.current.status).toEqual(FAILED));
  });

  it.each([
    ['a call whose result the middleware cannot find', call(null)],
    ['a sponsored call whose result it cannot find', sponsored(call(null))],
    ['a generalized account whose authorization it cannot look up', fromGa('unknown', SPEND)],
    ['a sponsored contract creation, which it does not expand', sponsored({ type: 'ContractCreateTx' })],
  ])('is neither confirmed nor failed for %s, and is not polled again', async (_kind, tx) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mine(100, tx);
    const { result } = watch(HASH, { refetchInterval: 1_000 });
    await waitFor(() => expect(result.current.status).toEqual(UNKNOWN));

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(middleware).toHaveBeenCalledOnce();
  });
});

describe('a transaction the middleware has not indexed', () => {
  it('stays pending', async () => {
    const { result } = watch(HASH);
    await waitFor(() => expect(result.current.status).toEqual(PENDING));
  });

  it('checks again until the middleware lists it as mined, then stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result } = watch(HASH, { refetchInterval: 1_000 });
    await waitFor(() => expect(result.current.status).toEqual(PENDING));

    mine(103, { type: 'SpendTx' });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    await waitFor(() => expect(result.current.status).toEqual({ ...CONFIRMED, blockNumber: 103 }));

    const reads = middleware.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(middleware).toHaveBeenCalledTimes(reads);
  });
});

describe('when the middleware cannot answer', () => {
  it('stays pending, without an error, while it is down', async () => {
    middlewareDown = true;
    const { result } = watch(HASH);
    await waitFor(() => expect(result.current.status).toEqual(PENDING));
    expect(result.current.error).toBeNull();
  });

  it('stays pending, without an error, when it cannot be reached', async () => {
    middleware.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { result } = watch(HASH);
    await waitFor(() => expect(result.current.status).toEqual(PENDING));
    expect(result.current.error).toBeNull();
  });
});

describe('what is not looked up', () => {
  it('leaves a hash from another chain pending without asking the middleware', async () => {
    const { result } = watch('0xabc');
    await waitFor(() => expect(result.current.status).toEqual(PENDING));
    expect(middleware).not.toHaveBeenCalled();
  });

  it('asks nothing while disabled or without a hash', async () => {
    const disabled = watch(HASH, { enabled: false });
    const empty = watch(undefined);
    await act(async () => {});
    expect(disabled.result.current.status).toBeNull();
    expect(empty.result.current.status).toBeNull();
    expect(middleware).not.toHaveBeenCalled();
  });
});
