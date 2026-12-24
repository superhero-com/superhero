import { useState, useEffect, useCallback } from 'react';
import { CONFIG } from '../config';
import type { TransactionStatus } from '../components/dex/types/dex';

interface UseTransactionStatusOptions {
  enabled?: boolean;
  refetchInterval?: number; // milliseconds
}

const PENDING: TransactionStatus = { confirmed: false, pending: true, failed: false };

const normalizeBlockHeight = (transaction: any): number | undefined => {
  const height = transaction?.block_height;
  return Number.isSafeInteger(height) && height > 0 ? height : undefined;
};

type Outcome = 'ok' | 'failed' | 'unknown';

const callOutcome = (returnType: unknown): Outcome => {
  if (returnType === 'ok') return 'ok';
  if (returnType === 'revert' || returnType === 'error') return 'failed';
  // null when the middleware finds no call record; "unknown" when a GA call lookup fails.
  return 'unknown';
};

/** How a mined transaction ended, from the call result the middleware merges into it. */
function readOutcome(tx: any): Outcome {
  if (typeof tx?.type !== 'string') return 'unknown';
  if (tx.type === 'PayingForTx') return readOutcome(tx.tx?.tx);
  if (tx.type === 'GAMetaTx') {
    return tx.return_type === 'ok' ? readOutcome(tx.tx?.tx) : callOutcome(tx.return_type);
  }
  if (tx.type === 'ContractCallTx' || tx.type === 'ContractCreateTx') return callOutcome(tx.return_type);
  return 'ok';
}

async function fetchTransactionStatus(hash: string): Promise<TransactionStatus> {
  // Neither the node nor the middleware knows hashes from other chains, such as Ethereum.
  if (!hash.startsWith('th_')) return PENDING;

  let transaction: any;
  try {
    const baseUrl = CONFIG.MIDDLEWARE_URL.replace(/\/$/, '');
    const response = await fetch(`${baseUrl}/v3/transactions/${encodeURIComponent(hash)}`);
    // 404 until a block holds the transaction; 5xx while the middleware is down.
    if (!response.ok) return PENDING;
    transaction = await response.json();
  } catch {
    return PENDING;
  }

  const blockNumber = normalizeBlockHeight(transaction);
  if (!blockNumber) return PENDING;
  const outcome = readOutcome(transaction.tx);

  // An unknown outcome is neither, so it is looked up again the next time it is shown.
  return {
    confirmed: outcome === 'ok',
    blockNumber,
    pending: false,
    failed: outcome === 'failed',
  };
}

export const useTransactionStatus = (
  txHash?: string,
  options: UseTransactionStatusOptions = {},
) => {
  const { enabled = true, refetchInterval = 5000 } = options;

  const [status, setStatus] = useState<TransactionStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!txHash || !enabled) return;

    setLoading(true);
    setError(null);

    try {
      const newStatus = await fetchTransactionStatus(txHash);
      setStatus(newStatus);
    } catch (err: any) {
      setError(err.message || 'Failed to fetch transaction status');
    } finally {
      setLoading(false);
    }
  }, [txHash, enabled]);

  // Initial fetch
  useEffect(() => {
    if (txHash && enabled) {
      refetch();
    }
  }, [txHash, enabled, refetch]);

  // Auto-refetch for pending transactions
  useEffect(() => {
    if (!txHash || !enabled || !status?.pending) return;

    const interval = setInterval(() => {
      refetch();
    }, refetchInterval);

    // eslint-disable-next-line consistent-return
    return () => clearInterval(interval);
  }, [txHash, enabled, status?.pending, refetchInterval, refetch]);

  return {
    status,
    loading,
    error,
    refetch,
  };
};
