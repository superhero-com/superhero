import { useEffect, useMemo, useState } from 'react';
import { getMarketTokens } from '@/libs/dexBackend';
import type { Token, TokenListState } from '../types/explore';

export function useTokenList(): TokenListState {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TokenListState['sort']>({ key: 'pairs_count', asc: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    getMarketTokens(sort.key, sort.asc).then((items) => {
      if (!current) return;
      if (items) setTokens(items);
      else setError('Failed to load tokens');
      setLoading(false);
    });
    return () => { current = false; };
  }, [sort.key, sort.asc, revision]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return tokens;
    return tokens.filter((token) => [token.symbol, token.name, token.address]
      .some((value) => value?.toLowerCase().includes(term)));
  }, [tokens, search]);

  return {
    tokens: filtered,
    search,
    sort,
    loading,
    error,
    setSearch,
    setSort,
    toggleSort: (key) => setSort((prev) => ({ key, asc: prev.key === key && !prev.asc })),
    refresh: () => setRevision((prev) => prev + 1),
  };
}
