import type { Node } from '@aeternity/aepp-sdk';
import { act, renderHook } from '@testing-library/react';
import {
  beforeEach, expect, it, vi,
} from 'vitest';
import {
  forgetSentCall, getSentCall, saveSentCall, type SentCall,
} from '@/libs/sendOnce';
import { useSentCall } from '../useSentCall';

const observe = vi.hoisted(() => vi.fn());
vi.mock('@/libs/sentTransaction', () => ({ observeTransaction: observe }));

const node = {} as Node;
const call = (key: string): SentCall<string> => ({
  key,
  details: `what ${key} did`,
  networkId: 'ae_uat',
  account: 'ak_first',
  contractAddress: 'ct_any',
  hash: `th_${key}` as const,
  nonce: 1,
  ttl: 30,
});
const settled = vi.fn();
const follow = (key: string) => renderHook(
  (current) => useSentCall<string>(current, node, settled),
  { initialProps: key },
);
const afterCheck = () => act(() => vi.advanceTimersByTimeAsync(3000));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  settled.mockClear();
  observe.mockReset().mockResolvedValue({ state: 'pending' });
  return () => { vi.useRealTimers(); };
});

it('follows a call from before a reload until it is settled, then forgets it', async () => {
  saveSentCall(call('a'));
  const { result } = follow('a');
  expect(result.current.sent).toEqual(call('a'));
  await afterCheck();
  expect(settled).not.toHaveBeenCalled();

  observe.mockResolvedValue({ state: 'expired' });
  await afterCheck();

  expect(settled).toHaveBeenCalledExactlyOnceWith(call('a'), { state: 'expired' });
  expect(result.current.sent).toBeUndefined();
  expect(getSentCall('a')).toBeUndefined();
});

it.each(['before', 'after'])('still reports a call that was sent %s its page was left', async (when) => {
  const { result, unmount } = follow('b');
  expect(result.current.sent).toBeUndefined();
  const { refresh } = result.current;
  if (when === 'after') unmount();
  saveSentCall(call('b'));
  act(() => refresh());
  if (when === 'before') {
    expect(result.current.sent?.hash).toBe('th_b');
    unmount();
  }

  observe.mockResolvedValue({ state: 'confirmed' });
  await afterCheck();

  expect(settled).toHaveBeenCalledExactlyOnceWith(call('b'), { state: 'confirmed' });
  expect(getSentCall('b')).toBeUndefined();
});

it('keeps a failure until its page is open to show it', async () => {
  saveSentCall(call('f'));
  const { unmount } = follow('f');
  unmount();
  observe.mockResolvedValue({ state: 'expired' });
  await afterCheck();
  expect(settled).not.toHaveBeenCalled();
  expect(getSentCall('f')).toEqual(call('f'));

  follow('f');
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(settled).toHaveBeenCalledExactlyOnceWith(call('f'), { state: 'expired' });
  expect(getSentCall('f')).toBeUndefined();
});

it('asks the chain less often after a minute', async () => {
  saveSentCall(call('g'));
  follow('g');
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(observe).toHaveBeenCalledTimes(21);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(observe).toHaveBeenCalledTimes(25);
});

it('does not forget a newer call than the one that settled', () => {
  const newer = { ...call('h'), hash: 'th_newer' as const };
  saveSentCall(newer);
  forgetSentCall(call('h'));
  expect(getSentCall('h')).toEqual(newer);
});

it('asks the chain once for a call that two pages follow', async () => {
  saveSentCall(call('c'));
  follow('c');
  follow('c');
  expect(observe).toHaveBeenCalledOnce();

  observe.mockResolvedValue({ state: 'expired' });
  await afterCheck();
  expect(observe).toHaveBeenCalledTimes(2);
  expect(settled).toHaveBeenCalledTimes(2);
});

it('has only the call of the key it was given last', async () => {
  saveSentCall(call('d'));
  const { result, rerender } = follow('d');
  rerender('e');
  expect(result.current.sent).toBeUndefined();
  rerender('d');
  expect(result.current.sent).toEqual(call('d'));

  observe.mockResolvedValue({ state: 'expired' });
  await afterCheck();
  expect(result.current.sent).toBeUndefined();
});
