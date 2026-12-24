import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { pendingPosts } from '@/features/social/utils/pendingPosts';
import type { Article } from './types';
import {
  ArticleNotFoundError, articleFromPost, fetchArticle, fetchArticles, fetchArticleSummary,
} from './api';

export function useArticle(id: string | null | undefined) {
  return useQuery({
    queryKey: ['article', id],
    enabled: !!id,
    queryFn: ({ signal }) => fetchArticle(id!, signal),
    staleTime: 5 * 60 * 1000,
    retry: (count, error) => !(error instanceof ArticleNotFoundError) && count < 2,
  });
}

export function useArticleSummary(id?: string) {
  return useQuery({
    queryKey: ['article-summary', id],
    enabled: !!id,
    queryFn: ({ signal }) => fetchArticleSummary(id!, signal),
    staleTime: 60 * 1000,
    retry: false,
  });
}

// The contract has executed, but the post index can be several seconds behind.
// Merge by original article id, keeping an edit in its original list position.
function withPendingArticles(indexed: Article[], author?: string) {
  const pending = new Map<string, Article>();
  pendingPosts({ includeEdits: true }).forEach((post) => {
    const article = articleFromPost(post);
    if (article && (!author || article.authorAddress === author) && !pending.has(article.id)) {
      pending.set(article.id, article);
    }
  });
  const items = indexed.map((article) => {
    const edit = pending.get(article.id);
    pending.delete(article.id);
    return edit?.edited && edit.authorAddress === article.authorAddress
      && edit.reference !== article.reference
      ? { ...edit, authorName: article.authorName, publishedAt: article.publishedAt }
      : article;
  });
  return [...pending.values()].filter((article) => !article.edited).concat(items);
}

export function useArticles(params: { author?: string; limit?: number } = {}) {
  return useInfiniteQuery({
    queryKey: ['articles', params.author ?? '', params.limit ?? 20],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => fetchArticles({ ...params, cursor: pageParam }, signal),
    getNextPageParam: (page) => page.nextCursor,
    select: ({ pages }) => withPendingArticles(pages.flatMap((page) => page.items), params.author),
    staleTime: 60 * 1000,
  });
}
