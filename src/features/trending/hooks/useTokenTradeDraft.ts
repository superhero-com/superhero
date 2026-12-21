import { useAtom, useStore } from 'jotai';
import { useCallback, useEffect, useMemo } from 'react';
import {
  activeTradeOrdersAtom, isPreparingTrade, tradeDraftAtom, type TradeDraft,
} from '@/atoms/tokenTradeAtoms';
import { useAeSdk } from '@/hooks/useAeSdk';
import { CONFIG } from '@/config';

export function useTokenTradeDraft(saleAddress?: string, tokenAddress?: string) {
  const { activeAccount, activeNetwork } = useAeSdk();
  const networkId = activeNetwork?.networkId ?? CONFIG.NETWORK;
  const scopeKey = JSON.stringify([networkId, activeAccount, saleAddress]);
  const context = JSON.stringify([networkId, activeAccount || null, saleAddress, tokenAddress]);
  const anonymousContext = JSON.stringify([networkId, null, saleAddress, tokenAddress]);
  const store = useStore();
  const [saved, setDraft] = useAtom(tradeDraftAtom);
  const blank: TradeDraft = useMemo(
    () => ({ context, isBuying: true, isTokenA: false }),
    [context],
  );
  const draftForContext = useCallback((current: TradeDraft | undefined) => {
    if (current?.context === context) return current;
    if (activeAccount && current?.context === anonymousContext) {
      return { ...current, context, error: undefined };
    }
    return blank;
  }, [activeAccount, anonymousContext, blank, context]);
  const draft = draftForContext(saved);

  useEffect(() => {
    if (saleAddress) setDraft(draftForContext);
  }, [draftForContext, saleAddress, setDraft]);

  const switchTradeView = useCallback((isBuying: boolean) => {
    if (isPreparingTrade(store.get(activeTradeOrdersAtom)[scopeKey])) return;
    setDraft((current) => (
      current?.context === context && current.isBuying === isBuying
        ? current : { ...blank, isBuying }
    ));
  }, [blank, context, scopeKey, setDraft, store]);

  const prefillBuy = useCallback((input: string) => {
    if (isPreparingTrade(store.get(activeTradeOrdersAtom)[scopeKey])) return;
    setDraft({ ...blank, input });
  }, [blank, scopeKey, setDraft, store]);

  return {
    blank, draft, context, networkId, scopeKey, switchTradeView, prefillBuy,
  };
}
