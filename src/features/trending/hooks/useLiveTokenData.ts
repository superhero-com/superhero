import { useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { TokenDto } from '@/api/generated';
import WebSocketClient from '@/libs/WebSocketClient';

export interface ILiveTokenData {
  token: TokenDto | null | undefined;
  onUpdate?: (token: TokenDto) => void;
}

/**
 * Custom React hook that provides live token data for a given token.
 * @param token - The token object.
 * @returns An object containing the reactive token data.
 */
// Rankings/holder counts aren't in the live push payload, so they still need
// an occasional refetch — but not on every single trade tick. Throttled per
// sale_address so a burst of trades collapses into one refetch per window.
const SECONDARY_REFETCH_THROTTLE_MS = 15_000;
const lastSecondaryRefetchAt = new Map<string, number>();

export function useLiveTokenData({ token, onUpdate }: ILiveTokenData) {
  // An incoming query result supersedes the previous push snapshot. Keeping an
  // independent full token here used to hide later REST supply/identity updates.
  const [liveUpdate, setLiveUpdate] = useState<{ source: typeof token; data: TokenDto }>();
  const tokenRef = useRef(token);
  tokenRef.current = liveUpdate?.source === token ? liveUpdate.data : token;
  const sourceRef = useRef(token);
  sourceRef.current = token;
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!token?.sale_address) return () => {};
    let active = true;
    const unsubscribe = WebSocketClient.subscribeForTokenUpdates(
      token.sale_address,
      (newComingTokenData: any) => {
        if (!active || tokenRef.current?.sale_address !== token.sale_address) return;
        const source = sourceRef.current;
        const newTokenData = {
          ...tokenRef.current,
          ...newComingTokenData.data,
        };

        tokenRef.current = newTokenData;
        setLiveUpdate({ source, data: newTokenData });

        queryClient.setQueryData(['TokensService.findByAddress', token.sale_address], newTokenData);
        queryClient.setQueryData(['TokensService.findByAddress', token.symbol], newTokenData);

        const now = Date.now();
        const lastRefetch = lastSecondaryRefetchAt.get(token.sale_address) || 0;
        if (now - lastRefetch >= SECONDARY_REFETCH_THROTTLE_MS) {
          lastSecondaryRefetchAt.set(token.sale_address, now);

          queryClient.refetchQueries({
            queryKey: ['TokensService.listTokenRankings', token.sale_address],
          });

          queryClient
            .refetchQueries({
              queryKey: ['TokensService.getHolders', token.sale_address],
            })
            .then(() => {
              queryClient.refetchQueries({
                queryKey: ['TokensService.findByAddress', token.symbol],
              });
            });
        }

        onUpdate?.(newTokenData);
      },
    );

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [token?.sale_address, token?.symbol, queryClient, onUpdate]);

  return {
    tokenData: liveUpdate?.source === token ? liveUpdate.data : token,
  };
}
