import { useTranslation } from 'react-i18next';
import AddressAvatar from '@/components/AddressAvatar';
import { useChainName } from '@/hooks/useChainName';
import { formatAddress } from '@/utils/address';
import type { Article } from './types';

/** Writer name: chain name, then the name the API sent, then a short address. */
export function useArticleAuthorName(article: Pick<Article, 'authorAddress' | 'authorName'>): string {
  const { chainName } = useChainName(article.authorAddress);
  return chainName || article.authorName || formatAddress(article.authorAddress, 6);
}

/** "Edited" and the day of the newest version, or null for an article nobody edited. */
export function useArticleEditedLabel(
  { edited, updatedAt }: Pick<Article, 'edited' | 'updatedAt'>,
  month: 'short' | 'long' = 'short',
): string | null {
  const { t, i18n } = useTranslation('social');
  const date = new Date(updatedAt ?? '');
  if (!edited || Number.isNaN(date.getTime())) return null;
  return t('articles.edited', {
    date: date.toLocaleDateString(i18n.resolvedLanguage, { day: 'numeric', month, year: 'numeric' }),
  });
}

export const ArticleAuthor = ({ article, size = 20 }: { article: Article; size?: number }) => {
  const name = useArticleAuthorName(article);
  return (
    <span className="article-card__author">
      <AddressAvatar address={article.authorAddress} size={size} />
      <bdi>{name}</bdi>
    </span>
  );
};
