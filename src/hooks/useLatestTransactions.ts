import { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { TransactionsService } from '@/api/generated/services/TransactionsService';
import { normalizeTransaction, type NormalizedTransaction, type TransactionRow } from '@/utils/transactionNormalization';
import type { CustomPagination } from '../utils/types';

import WebSocketClient from '../libs/WebSocketClient';

// Global state to maintain singleton pattern like Vue composable
let initialized = false;
let unsubscribeLatestTransactions: (() => void) | null = null;

type TransactionDtoWithToken = NormalizedTransaction & { token: TokenDto };
type IncludedTransaction = TransactionRow & { token: TokenDto };

export function useLatestTransactions() {
  const queryClient = useQueryClient();
  const [latestTransactions, setLatestTransactions] = useState<TransactionDtoWithToken[]>([]);

  // Initialize WebSocket subscription (singleton pattern)
  useEffect(() => {
    if (!initialized) {
      initialized = true;

      //   Use the token transaction channel like the carousel component
      unsubscribeLatestTransactions = WebSocketClient.subscribeForTransactions(
        (payload) => {
          if (!payload?.token?.sale_address || !payload.data) return;
          const normalizedTransaction = normalizeTransaction({
            token: payload.token,
            ...payload.data,
          });

          // Update React Query cache for different page sizes
          const pages = [10, 20, 50, 100];
          pages.forEach((page) => {
            queryClient.setQueryData(
              ['TransactionsService.listTransactions', payload.token.sale_address, page, 1],
              (oldData: Awaited<CustomPagination<TransactionDtoWithToken>> | undefined) => ({
                meta: {
                  ...(oldData?.meta || {}),
                  totalItems: (oldData?.meta.totalItems || 0) + 1,
                },
                items: [normalizedTransaction, ...(oldData?.items || []).slice(0, page - 1)],
              }),
            );
          });

          setLatestTransactions((prev) => (
            [normalizedTransaction, ...prev].slice(0, 50)
          ));
        },
      );

      TransactionsService.listTransactions({
        limit: 50,
        page: 1,
        includes: 'token',
      }).then((page: { items?: IncludedTransaction[] }) => {
        const rows: IncludedTransaction[] | undefined = Array.isArray(page) ? page : page?.items;
        if (Array.isArray(rows)) setLatestTransactions(rows.map(normalizeTransaction));
      }).catch(() => {
        // A missed initial page must not interrupt live updates.
      });
    }

    return () => {
      initialized = false;
      unsubscribeLatestTransactions?.();
    };
  }, [queryClient]);

  return {
    latestTransactions,
    setLatestTransactions,
    unsubscribeLatestTransactions,
  };
}
