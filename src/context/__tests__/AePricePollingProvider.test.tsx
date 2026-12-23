import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { SuperheroApi } from '@/api/backend';
import { currencyRatesUpdatedAtAtom } from '@/atoms/currencyAtoms';
import { useCurrencies } from '@/hooks/useCurrencies';
import { AePricePollingProvider } from '../AePricePollingProvider';

describe('AePricePollingProvider', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('re-renders prices only when a poll brings different rates', async () => {
    const getRates = vi.spyOn(SuperheroApi, 'getCurrencyRates')
      .mockImplementation(async () => ({ usd: 0.02, eur: 0.018 }) as any);
    const store = createStore();
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <AePricePollingProvider>{children}</AePricePollingProvider>
        </QueryClientProvider>
      </Provider>
    );
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useCurrencies();
    }, { wrapper });
    const poll = async () => {
      const previous = store.get(currencyRatesUpdatedAtAtom);
      vi.spyOn(Date, 'now').mockReturnValue(Number(previous) + 20_000);
      await act(() => queryClient.refetchQueries({ queryKey: ['currency-rates'] }));
      expect(store.get(currencyRatesUpdatedAtAtom)).not.toBe(previous);
    };
    await waitFor(() => expect(result.current.currencyRates?.usd).toBe(0.02));

    renders = 0;
    await poll();
    expect(renders).toBe(0);

    getRates.mockResolvedValue({ usd: 0.03, eur: 0.018 } as any);
    await poll();
    await waitFor(() => expect(result.current.currencyRates?.usd).toBe(0.03));
    expect(renders).toBe(1);
  });
});
