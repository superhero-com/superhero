import { API_BASE_URL } from '@/config';
import { imageUrl, parseImageReference } from '@/features/profile-images/api';
import { ARTICLE_ID_PATTERN } from './article-link';
import { excerptFromMarkdown, readingMinutes } from './reading-time';
import { ArticleRequestError } from './errors';
import type {
  Article, ArticleDocument, ArticleDocumentWrite, ArticleDto, ArticlesConfig,
} from './types';

export { ArticleRequestError };

const ARTICLES_API = `${API_BASE_URL.replace(/\/$/, '')}/api/articles`;
export const ARTICLE_REFERENCE = /^ipfs:superhero:articles:bafy[a-z2-7]{55}$/;
const ARTICLE_EDIT = /^article-edit:(\d{1,20}_v3)$/;

export class ArticleNotFoundError extends Error {
  constructor(id: string) {
    super(`Article ${id} not found`);
    this.name = 'ArticleNotFoundError';
  }
}

export function toArticle(dto: ArticleDto): Article {
  const body = dto.body ?? undefined;
  const cover = dto.cover && parseImageReference(dto.cover) ? dto.cover : undefined;
  return {
    id: dto.id,
    title: dto.title.trim(),
    excerpt: (dto.excerpt || (body ? excerptFromMarkdown(body) : '')).trim(),
    body,
    cover,
    coverUrl: cover ? imageUrl(cover, 'full') : undefined,
    authorAddress: dto.author_address,
    // The API sends the address as the name of a writer who has none.
    authorName: (dto.author_name !== dto.author_address && dto.author_name) || undefined,
    publishedAt: dto.published_at,
    updatedAt: dto.updated_at || undefined,
    edited: !!dto.edited,
    readingMinutes: body ? readingMinutes(body) : undefined,
    postId: dto.post_id || dto.id,
    reference: dto.reference || undefined,
    language: dto.language || undefined,
  };
}

/**
 * The article a feed post carries, read from the post alone: `media` holds the
 * document reference, the optional cover and, on an edit, `article-edit:<article id>`.
 * The post text is `<title>\n\n<excerpt>`.
 */
export function articleFromPost(post: {
  id?: string; content?: string; media?: unknown; sender_address?: string; created_at?: string;
}): Article | null {
  if (!post.id || !post.sender_address) return null;
  const media = Array.isArray(post.media) ? post.media.filter((m): m is string => typeof m === 'string') : [];
  const reference = media.find((m) => ARTICLE_REFERENCE.test(m));
  if (!reference) return null;
  const postId = `${String(post.id).replace(/_v3$/, '')}_v3`;
  if (!/^\d{1,20}_v3$/.test(postId)) return null;
  const editOf = media.map((m) => ARTICLE_EDIT.exec(m)?.[1]).find(Boolean);
  const [title = '', ...rest] = (post.content ?? '').split('\n');
  return toArticle({
    id: editOf || postId,
    post_id: editOf || postId,
    edited: !!editOf,
    reference,
    title,
    excerpt: rest.join(' ').trim(),
    cover: media.find((m) => m.startsWith('ipfs:superhero:images:') && parseImageReference(m)?.preview === false),
    author_address: post.sender_address,
    published_at: post.created_at ?? '',
    updated_at: editOf ? post.created_at : undefined,
  });
}

async function request<T>(
  path: string,
  init: {
    method?: 'GET' | 'POST'; body?: unknown; token?: string; signal?: AbortSignal; timeoutMs?: number;
  } = {},
): Promise<T | null> {
  const method = init.method ?? 'GET';
  const timeout = AbortSignal.timeout(init.timeoutMs ?? 15000);
  const response = await fetch(`${ARTICLES_API}${path}`, {
    method,
    headers: {
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: 'omit',
    redirect: 'error',
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
  if (response.status === 404 && method === 'GET') return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ArticleRequestError(typeof data?.message === 'string' ? data.message : `Request failed (${response.status})`, response.status);
  }
  if (!data || typeof data !== 'object') throw new ArticleRequestError('Invalid article response.', response.status);
  return data as T;
}

/** `GET /api/articles/:id`: the post fields plus the document read from IPFS. */
export async function fetchArticle(id: string, signal?: AbortSignal): Promise<Article> {
  if (!ARTICLE_ID_PATTERN.test(id)) throw new ArticleNotFoundError(id);
  const dto = await request<ArticleDto>(`/${encodeURIComponent(id)}`, { signal });
  if (!dto) throw new ArticleNotFoundError(id);
  if (typeof dto.body !== 'string' || !dto.body.trim()) throw new ArticleRequestError('Missing article body.', 502);
  return toArticle(dto);
}

// Summary reads never populate the editor's full-document cache. Older API
// versions serve only the detail route, so fall back during a rolling upgrade.
export async function fetchArticleSummary(id: string, signal?: AbortSignal): Promise<Article> {
  if (!ARTICLE_ID_PATTERN.test(id)) throw new ArticleNotFoundError(id);
  const dto = await request<ArticleDto>(`/${encodeURIComponent(id)}/summary`, { signal });
  return dto ? toArticle(dto) : fetchArticle(id, signal);
}

/** `GET /api/articles`: published articles from the chain posts index, newest first. */
export async function fetchArticles(
  params: { author?: string; limit?: number; cursor?: string } = {},
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ limit: String(params.limit ?? 20) });
  if (params.author) query.set('author', params.author);
  if (params.cursor) query.set('cursor', params.cursor);
  const page = await request<{ items: ArticleDto[]; next_cursor?: string | null }>(`?${query}`, { signal });
  if (!Array.isArray(page?.items)) throw new ArticleRequestError('Article list unavailable.', 502);
  return { items: page.items.map(toArticle), nextCursor: page.next_cursor || undefined };
}

export async function fetchArticlesConfig(signal?: AbortSignal): Promise<ArticlesConfig> {
  return (await request<ArticlesConfig>('/config', { signal })) ?? { enabled: false };
}

// The API strips control characters before it creates the on-chain text.
export const cleanText = (value: string) => value.replace(/\r\n?/g, '\n')
  .replace(/\p{Cc}/gu, (character) => {
    if (character === '\t' || character === '\n' || character.charCodeAt(0) > 127) return character;
    return '';
  });

/**
 * `POST /api/articles/documents` with the profile media session token: the API
 * checks the images, pins the document on IPFS and returns the post to send.
 */
export async function pinArticleDocument(
  input: ArticleDocumentWrite,
  token: string,
  signal?: AbortSignal,
): Promise<ArticleDocument> {
  const doc = await request<ArticleDocument>('/documents', {
    method: 'POST', body: input, token, signal, timeoutMs: 110000,
  });
  // Only ask the wallet to publish the title, excerpt and attachments the writer chose.
  const title = cleanText(input.title).replace(/\s+/g, ' ').trim();
  const excerpt = excerptFromMarkdown(cleanText(input.body).trim());
  const media = [
    doc?.reference,
    ...(input.cover ? [input.cover] : []),
    ...(input.supersedes ? [`article-edit:${input.supersedes}`] : []),
  ];
  if (!doc || !ARTICLE_REFERENCE.test(doc.reference) || doc.reference !== `ipfs:superhero:articles:${doc.cid}`
    || doc.content !== (excerpt ? `${title}\n\n${excerpt}` : title)
    || !Array.isArray(doc.media) || doc.media.length !== media.length
    || doc.media.some((value, index) => value !== media[index])) {
    throw new Error('Invalid article document response.');
  }
  return doc;
}
