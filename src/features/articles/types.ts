export type Article = {
  /** The Tipping post id of the first version (`<n>_v3`). */
  id: string;
  title: string;
  excerpt: string;
  /** Markdown. Raw HTML is not rendered. Only the article page loads it. */
  body?: string;
  /** Cover image reference (`ipfs:superhero:images:<cid>`). */
  cover?: string;
  /** Cover as an https URL, for display. */
  coverUrl?: string;
  authorAddress: string;
  authorName?: string;
  publishedAt: string;
  updatedAt?: string;
  edited?: boolean;
  /** Only available after reading the Markdown. */
  readingMinutes?: number;
  /** Original feed post across all versions. Tips and replies use this post. */
  postId?: string;
  /** IPFS document reference (`ipfs:superhero:articles:<cid>`). */
  reference?: string;
  language?: string;
};

/** `GET /api/articles` item, plus the document fields `GET /api/articles/:id` adds. */
export type ArticleDto = {
  id: string;
  post_id?: string | null;
  cid?: string | null;
  reference?: string | null;
  title: string;
  excerpt?: string | null;
  cover?: string | null;
  author_address: string;
  author_name?: string | null;
  published_at: string;
  updated_at?: string | null;
  edited?: boolean | null;
  body?: string | null;
  language?: string | null;
  images?: string[] | null;
};

/** Body of `POST /api/articles/documents`. */
export type ArticleDocumentWrite = {
  title: string;
  body: string;
  cover: string | null;
  language: string | null;
  /** The article id when this publishes a new version. */
  supersedes: string | null;
};

/** The pinned document, and the exact post text and media to send for it. */
export type ArticleDocument = {
  cid: string;
  reference: string;
  content: string;
  media: string[];
};

export type ArticlesConfig = {
  enabled: boolean;
  network?: string;
  maxBodyBytes?: number;
  maxImages?: number;
};
