import type { ContextType, ReactNode } from 'react';
import { Provider as JotaiProvider, createStore } from 'jotai';

import { AeSdkContext } from '@/context/AeSdkProvider';

/**
 * A wrapper for `renderHook` that gives hooks a Jotai store and an initialised AeSdk context,
 * with `sdk` as both the wallet and the static SDK. `context` overrides other context fields.
 */
export function sdkWrapper(
  sdk: unknown,
  {
    store = createStore(),
    context = {},
  }: { store?: ReturnType<typeof createStore>; context?: Record<string, unknown> } = {},
) {
  const value = {
    aeSdk: sdk,
    staticAeSdk: sdk,
    sdkInitialized: true,
    addStaticAccount: () => {},
    ...context,
  } as unknown as ContextType<typeof AeSdkContext>;
  const SdkWrapper = ({ children }: { children: ReactNode }) => (
    <JotaiProvider store={store}>
      <AeSdkContext.Provider value={value}>{children}</AeSdkContext.Provider>
    </JotaiProvider>
  );
  return SdkWrapper;
}
