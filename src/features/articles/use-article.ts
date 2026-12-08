import { useQuery } from '@tanstack/react-query';
import { ArticleNotFoundError, fetchArticle, fetchArticles } from './api';

export function useArticle(id: string | null | undefined) {
  return useQuery({
    queryKey: ['article', id],
    enabled: !!id,
    queryFn: ({ signal }) => fetchArticle(id!, signal),
    staleTime: 5 * 60 * 1000,
    retry: (count, error) => !(error instanceof ArticleNotFoundError) && count < 2,
  });
}

export function useArticles(params: { author?: string; limit?: number } = {}) {
  return useQuery({
    queryKey: ['articles', params.author ?? '', params.limit ?? 20],
    queryFn: ({ signal }) => fetchArticles(params, signal),
    staleTime: 60 * 1000,
  });
}
