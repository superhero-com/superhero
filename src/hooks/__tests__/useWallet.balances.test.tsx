import { act, renderHook } from '@testing-library/react';
import { Provider } from 'jotai';
import { afterEach, expect, it } from 'vitest';
import { useWallet } from '../useWallet';

const key = 'wallet:tokenBalances';
afterEach(() => localStorage.removeItem(key));

it('updates an existing balance and preserves other tokens and exact amounts on reload', () => {
  const saved = [{ token: 'Z', balance: '1000000000000000001' }];
  localStorage.setItem(key, JSON.stringify(saved));
  const { result, unmount } = renderHook(useWallet, { wrapper: Provider });
  act(() => {
    result.current.addTokenBalance({ token: 'A', balance: '3' });
    result.current.addTokenBalance({ token: 'A', balance: '7' });
  });
  const expected = [{ token: 'A', balance: '7' }, ...saved];
  expect(result.current.tokenBalances).toEqual(expected);
  unmount();
  const reload = renderHook(useWallet, { wrapper: Provider });
  expect(reload.result.current.tokenBalances).toEqual(expected);
});
