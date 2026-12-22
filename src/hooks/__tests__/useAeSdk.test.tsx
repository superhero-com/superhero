import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ContextType, ReactNode } from 'react';
import {
  describe, expect, it, vi,
} from 'vitest';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { AeSdkContext } from '@/context/AeSdkProvider';
import { useAeSdk } from '../useAeSdk';

vi.mock('@/libs/WebSocketClient', () => ({ default: {} }));

describe('useAeSdk', () => {
  it('tells an action that is still running about an account selected since', () => {
    const store = createStore();
    store.set(activeAccountAtom, 'ak_first');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>
        <AeSdkContext.Provider value={{} as ContextType<typeof AeSdkContext>}>
          {children}
        </AeSdkContext.Provider>
      </Provider>
    );
    const { result } = renderHook(useAeSdk, { wrapper });
    const { isActiveAccount } = result.current;
    expect(isActiveAccount('ak_first')).toBe(true);

    act(() => store.set(activeAccountAtom, 'ak_second'));

    expect(isActiveAccount('ak_first')).toBe(false);
    expect(isActiveAccount('ak_second')).toBe(true);
  });
});
