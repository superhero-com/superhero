import type { AeSdkBase } from '@aeternity/aepp-sdk';
import { CONFIG } from '@/config';
import { sendTippingPost } from '@/features/social/utils/sendPost';
import type { SentCall } from '@/libs/sendOnce';
import { decodeReturnValue, type TransactionReceipt } from '@/libs/sentTransaction';
import { cleanText, toArticle } from './api';
import type { DraftText } from './drafts';
import type { Article, ArticleDocument } from './types';

/** What its page needs to show an article once its post is confirmed, maybe after a reload. */
export type SentArticle = DraftText & {
  document: Pick<ArticleDocument, 'reference' | 'content' | 'media'>;
  language: string | null;
  /** The article this is a new version of. */
  edited?: Pick<Article, 'id' | 'authorName' | 'publishedAt'>;
  sentAt: string;
};

export const sentArticleKey = (author: string, articleId?: string) => (
  `article:${JSON.stringify([CONFIG.NETWORK, author, articleId ?? 'new'])}`
);

/**
 * Sends the post that puts the article on chain, from the writer's wallet:
 * Tipping v3 `post_without_tip` with exactly the text and media the API returned
 * for the pinned document. An article can't be deleted, so it is sent once.
 */
export async function sendArticle(
  sdk: AeSdkBase,
  author: string,
  article: SentArticle,
  key = sentArticleKey(author, article.edited?.id),
): Promise<void> {
  const { content, media } = article.document;
  await sendTippingPost(sdk, {
    key, author, content, media, details: article,
  });
}

/** The article a confirmed post carries, and the id of that post (`<n>_v3`). */
export function publishedArticle(
  { account, details }: SentCall<SentArticle>,
  receipt: TransactionReceipt,
): { article: Article; postId: string } {
  const postNumber = String(decodeReturnValue(receipt, 'int'));
  if (!/^\d{1,20}$/.test(postNumber)) {
    throw new Error('Could not verify the article post. Check your wallet before retrying.');
  }
  const postId = `${postNumber}_v3`;
  const { document, edited, sentAt } = details;
  const id = edited?.id ?? postId;
  const [title, excerpt] = document.content.split('\n\n');
  const article = toArticle({
    id,
    post_id: id,
    reference: document.reference,
    title,
    excerpt,
    body: cleanText(details.body).trim(),
    cover: details.cover,
    language: details.language,
    author_address: account,
    author_name: edited?.authorName,
    published_at: edited?.publishedAt ?? sentAt,
    updated_at: sentAt,
    edited: !!edited,
  });
  return { article, postId };
}
