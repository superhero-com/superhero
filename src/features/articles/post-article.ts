import type { PostDto } from '@/api/generated';

/** The text the contract stores for an article: its title, then its excerpt. */
export const articleText = ({ title, excerpt }: { title: string; excerpt?: string }) => (
  [title, excerpt].filter(Boolean).join('\n\n')
);

/** An edited article's post keeps its first text, cover and date: this puts in the newest. */
export function newestArticlePost(post: PostDto): PostDto & { updated_at?: string } {
  const { article } = post;
  if (!article?.edited) return post;
  return {
    ...post,
    content: articleText(article),
    media: article.cover ? [article.cover] : [],
    updated_at: article.updated_at,
  };
}
