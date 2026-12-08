import AddressAvatar from '@/components/AddressAvatar';
import { useChainName } from '@/hooks/useChainName';
import { formatAddress } from '@/utils/address';
import type { Article } from './types';

/** Writer name: chain name, then the name the API sent, then a short address. */
export function useArticleAuthorName(article: Pick<Article, 'authorAddress' | 'authorName'>): string {
  const { chainName } = useChainName(article.authorAddress);
  return chainName || article.authorName || formatAddress(article.authorAddress, 6);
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
