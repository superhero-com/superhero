/** `hidden` is set by moderation; writers move between draft and published. */
export type ArticleStatus = 'draft' | 'published' | 'hidden';

export type Article = {
  id: string;
  title: string;
  excerpt: string;
  /** Markdown. Raw HTML is not rendered. */
  body?: string;
  coverUrl?: string;
  authorAddress: string;
  authorName?: string;
  publishedAt: string;
  readingMinutes: number;
  /** Feed post that announces the article. Tips and replies use this post. */
  postId?: string;
  language?: string;
  status?: ArticleStatus;
};

/** Shape proposed for `GET /api/articles/:id` on superhero-api. */
export type ArticleDto = {
  id: string;
  title: string;
  excerpt?: string | null;
  body?: string | null;
  cover_url?: string | null;
  author_address: string;
  author_name?: string | null;
  published_at: string;
  reading_minutes?: number | null;
  post_id?: string | null;
  language?: string | null;
  status?: ArticleStatus | null;
};

/** Body of `POST /api/articles` and `PATCH /api/articles/:id` (proposed). */
export type ArticleWrite = {
  title: string;
  body: string;
  cover_url: string | null;
  status: Exclude<ArticleStatus, 'hidden'>;
  post_id?: string;
  language?: string;
};
