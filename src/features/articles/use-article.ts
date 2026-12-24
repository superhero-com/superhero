import { useMemo } from 'react';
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

/**
 * The article a feed post carries. Anyone can post an edit marker, so until the API has checked it
 * the card shows this post's own text and links to this post's own id, which opens the original
 * when the edit is real.
 */
export function usePostArticle(post: Parameters<typeof articleFromPost>[0]): Article | null {
  const own = useMemo(() => {
    const article = articleFromPost(post);
    const id = `${String(post.id).replace(/_v3$/, '')}_v3`;
    return article && {
      ...article, id, postId: id, edited: false, updatedAt: undefined,
    };
  }, [post]);
  const { data: summary } = useArticleSummary(own?.id);
  return summary && summary.authorAddress === own?.authorAddress ? summary : own;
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
