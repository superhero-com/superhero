import { useQuery } from '@tanstack/react-query';
import { SuperheroApi } from '@/api/backend';
import type { PostApiResponse } from '@/features/social/types';
import { useContentSettings } from '@/hooks/useContentSettings';
import type { Article } from './types';

// The list endpoint does not return the language stored in each IPFS document.
// Match the posts API's script detection on the visible title and excerpt instead
// of fetching every full document. Neutral titles remain readable in any language.
export function articleLanguage(article: Pick<Article, 'title' | 'excerpt' | 'language'>) {
  const declared = article.language?.trim().toLowerCase().split(/[-_]/)[0];
  if (declared) return declared;

  const text = `${article.title} ${article.excerpt}`
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
    .replace(/\b(?:ak|ct|th|ok|nm|ch)_[1-9A-HJ-NP-Za-km-z]+/gu, ' ')
    .replace(/[@#][A-Za-z0-9_.-]+/gu, ' ');
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const arabic = text.match(/\p{Script=Arabic}/gu)?.length ?? 0;
  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const strongest = Math.max(han, arabic, cyrillic);
  if (strongest && strongest * 4 >= latin) {
    if (strongest === han) return 'zh';
    return strongest === arabic ? 'ar' : 'ru';
  }
  return latin ? 'en' : 'und';
}

export function useArticleDiscovery() {
  const {
    language, order, weights, setLanguage,
  } = useContentSettings();
  const selected = language === 'all' ? undefined : language;
  const custom = Object.keys(weights).length > 0;
  const popular = order === 'popular' || (!order && custom);

  // One bounded request promotes matching posts in the loaded catalog. The
  // independent cursor and the chronological fallback never depend on ranking.
  const { data: positions } = useQuery({
    queryKey: ['article-popularity', selected, weights],
    enabled: popular,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const response: PostApiResponse = await SuperheroApi.listPopularPosts({
        page: 1, limit: 100, language: selected, weights: custom ? weights : undefined,
      });
      const ranks = new Map<string, number>();
      if (Array.isArray(response?.items)) {
        response.items.forEach((post, index) => {
          const id = post?.article?.id || post?.id;
          if (id && !ranks.has(id)) ranks.set(id, index);
        });
      }
      return ranks;
    },
  });

  return { selected, setLanguage, positions: popular ? positions : undefined };
}
