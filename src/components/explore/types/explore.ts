import type { DexTokenDto } from '@/api/generated';
import type { DexHistoryItem, DexTokenOrder } from '@/libs/dexBackend';

export type Token = DexTokenDto;

export interface Pair {
  address: string;
  token0: string;
  token1: string;
  token0Address?: string;
  token1Address?: string;
  token0Symbol?: string;
  token1Symbol?: string;
  tvl?: string;
  volume24h?: string;
  tvlUsd?: string;
  volumeUsdYear?: string;
  volumeUsdAll?: string;
  transactions?: number;
  synchronized?: boolean;
}

export type Transaction = DexHistoryItem;

export interface TokenListState {
  tokens: Token[];
  search: string;
  sort: { key: DexTokenOrder; asc: boolean };
  loading: boolean;
  error: string | null;
  setSearch: (search: string) => void;
  setSort: (sort: { key: DexTokenOrder; asc: boolean }) => void;
  toggleSort: (key: DexTokenOrder) => void;
  refresh: () => void;
}

export interface PairListState {
  pairs: Pair[];
  search: string;
  sort: {
    key: 'transactions' | 'address' | 'pair';
    asc: boolean;
  };
  loading: boolean;
  error: string | null;
  setSearch: (search: string) => void;
  setSort: (sort: { key: 'transactions' | 'address' | 'pair'; asc: boolean }) => void;
  toggleSort: (key: 'transactions' | 'address' | 'pair') => void;
  refresh: () => void;
}

export interface TransactionListState {
  transactions: Transaction[];
  type: 'all' | 'swap' | 'add' | 'remove';
  window: '24h' | '7d';
  loading: boolean;
  error: string | null;
  setType: (type: 'all' | 'swap' | 'add' | 'remove') => void;
  setWindow: (window: '24h' | '7d') => void;
  refresh: () => void;
}
