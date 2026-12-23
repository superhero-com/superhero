import { API_BASE_URL } from '@/config';
import { imageUrl } from '@/features/profile-images/api';
import { ARTICLE_ID_PATTERN } from './article-link';
import { excerptFromMarkdown, readingMinutes } from './reading-time';
import { ArticleRequestError } from './errors';
import type {
  Article, ArticleDocument, ArticleDocumentWrite, ArticleDto, ArticlesConfig,
} from './types';

export { ArticleRequestError };

const ARTICLES_API = `${API_BASE_URL.replace(/\/$/, '')}/api/articles`;
export const ARTICLE_REFERENCE = /^ipfs:superhero:articles:bafy[a-z2-7]{50,}$/;
const ARTICLE_EDIT = /^article-edit:(\d+_v3)$/;

export class ArticleNotFoundError extends Error {
  constructor(id: string) {
    super(`Article ${id} not found`);
    this.name = 'ArticleNotFoundError';
  }
}

export function toArticle(dto: ArticleDto): Article {
  const body = dto.body ?? undefined;
  const cover = dto.cover || undefined;
  return {
    id: dto.id,
    title: dto.title.trim(),
    excerpt: (dto.excerpt || (body ? excerptFromMarkdown(body) : '')).trim(),
    body,
    cover,
    coverUrl: cover ? imageUrl(cover, 'full') : undefined,
    authorAddress: dto.author_address,
    authorName: dto.author_name || undefined,
    publishedAt: dto.published_at,
    updatedAt: dto.updated_at || undefined,
    edited: !!dto.edited,
    readingMinutes: body ? readingMinutes(body) : 1,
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
  const editOf = media.map((m) => ARTICLE_EDIT.exec(m)?.[1]).find(Boolean);
  const [title = '', ...rest] = (post.content ?? '').split('\n');
  return toArticle({
    id: editOf || postId,
    post_id: postId,
    reference,
    title,
    excerpt: rest.join(' ').trim(),
    cover: media.find((m) => m.startsWith('ipfs:superhero:images:')),
    author_address: post.sender_address,
    published_at: post.created_at ?? '',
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
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ArticleRequestError(typeof data?.message === 'string' ? data.message : `Request failed (${response.status})`, response.status);
  }
  return data as T;
}

/** `GET /api/articles/:id`: the post fields plus the document read from IPFS. */
export async function fetchArticle(id: string, signal?: AbortSignal): Promise<Article> {
  if (!ARTICLE_ID_PATTERN.test(id)) throw new ArticleNotFoundError(id);
  const dto = await request<ArticleDto>(`/${encodeURIComponent(id)}`, { signal });
  if (!dto) throw new ArticleNotFoundError(id);
  return toArticle(dto);
}

/** `GET /api/articles`: published articles from the chain posts index, newest first. */
export async function fetchArticles(
  params: { author?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<Article[]> {
  const query = new URLSearchParams({ limit: String(params.limit ?? 20) });
  if (params.author) query.set('author', params.author);
  const page = await request<{ items: ArticleDto[] }>(`?${query}`, { signal });
  return (page?.items ?? []).map(toArticle);
}

export async function fetchArticlesConfig(signal?: AbortSignal): Promise<ArticlesConfig> {
  return (await request<ArticlesConfig>('/config', { signal })) ?? { enabled: false };
}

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
    method: 'POST', body: input, token, signal, timeoutMs: 60000,
  });
  if (!doc || typeof doc.content !== 'string' || !doc.content.trim() || !Array.isArray(doc.media)
    || doc.media.some((m) => typeof m !== 'string')
    || doc.media[0] !== doc.reference || !ARTICLE_REFERENCE.test(doc.reference)
    || (input.supersedes && !doc.media.includes(`article-edit:${input.supersedes}`))) {
    throw new Error('Invalid article document response.');
  }
  return doc;
}
