import type { QueryClient } from '@tanstack/react-query';
import { insertPostIntoFeeds, trackPublishedPost } from '@/features/social/utils/pendingPosts';
import type { Article, ArticleDocument } from './types';

/** Update the reader and any open edit links while the indexer catches up. */
export function cachePublication(
  client: QueryClient,
  article: Article,
  document: Pick<ArticleDocument, 'content' | 'media'>,
  postId: string,
  hash: string,
) {
  const aliases = client.getQueriesData<Article>({ queryKey: ['article'] });
  aliases.forEach(([key, cached]) => {
    if (cached?.id === article.id && key[1] !== article.id) client.setQueryData(key, article);
  });
  new Set([article.id, postId]).forEach((id) => {
    client.setQueryData(['article', id], article);
    client.setQueryData(['article-summary', id], article);
  });

  // Reuse the timeline's mined-post recovery. Persist only the public Tipping
  // post, never the local draft or the IPFS document.
  const post = {
    id: postId,
    content: document.content,
    media: document.media,
    sender_address: article.authorAddress,
    created_at: article.updatedAt,
    total_comments: 0,
    tx_hash: hash,
    type: 'post_without_tip',
    topics: [],
  };
  trackPublishedPost({
    account: article.authorAddress, txHash: hash, post, articleId: article.id,
  });
  if (!article.edited) insertPostIntoFeeds(client, post);
  client.invalidateQueries({ queryKey: ['articles'] });
}
