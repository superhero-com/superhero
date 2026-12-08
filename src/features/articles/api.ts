import { API_BASE_URL } from '@/config';
import { ARTICLES_DEMO } from './config';
import { ARTICLE_ID_PATTERN } from './article-link';
import { excerptFromMarkdown, readingMinutes } from './reading-time';
import { ArticleRequestError } from './errors';
import type { Article, ArticleDto, ArticleWrite } from './types';

export { ArticleRequestError };

const ARTICLES_API = `${API_BASE_URL.replace(/\/$/, '')}/api/articles`;

export class ArticleNotFoundError extends Error {
  constructor(id: string) {
    super(`Article ${id} not found`);
    this.name = 'ArticleNotFoundError';
  }
}

export function toArticle(dto: ArticleDto): Article {
  const body = dto.body ?? undefined;
  return {
    id: dto.id,
    title: dto.title.trim(),
    excerpt: (dto.excerpt || (body ? excerptFromMarkdown(body) : '')).trim(),
    body,
    coverUrl: dto.cover_url || undefined,
    authorAddress: dto.author_address,
    authorName: dto.author_name || undefined,
    publishedAt: dto.published_at,
    readingMinutes: dto.reading_minutes || (body ? readingMinutes(body) : 1),
    postId: dto.post_id || undefined,
    language: dto.language || undefined,
    status: dto.status || undefined,
  };
}

async function demoArticles(): Promise<ArticleDto[]> {
  const { demoList } = await import('./demo/store');
  return demoList();
}

/** Signed-in write to the articles API. The token comes from `useArticleSession`. */
export async function articleRequest<T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  token?: string,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(30000);
  const response = await fetch(`${ARTICLES_API}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ArticleRequestError(typeof data?.message === 'string' ? data.message : `Request failed (${response.status})`, response.status);
  }
  return data as T;
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(`${ARTICLES_API}${path}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json() as Promise<T>;
}

export async function fetchArticle(id: string, signal?: AbortSignal): Promise<Article> {
  if (!ARTICLE_ID_PATTERN.test(id)) throw new ArticleNotFoundError(id);
  const dto = ARTICLES_DEMO
    ? (await demoArticles()).find((item) => item.id === id) ?? null
    : await getJson<ArticleDto>(`/${encodeURIComponent(id)}`, signal);
  if (!dto) throw new ArticleNotFoundError(id);
  return toArticle(dto);
}

export async function fetchArticles(
  params: { author?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<Article[]> {
  const limit = params.limit ?? 20;
  if (ARTICLES_DEMO) {
    return (await demoArticles())
      .filter((item) => !item.status || item.status === 'published')
      .filter((item) => !params.author || item.author_address === params.author)
      .slice(0, limit)
      .map(toArticle);
  }
  const query = new URLSearchParams({ limit: String(limit) });
  if (params.author) query.set('author', params.author);
  const page = await getJson<{ items: ArticleDto[] }>(`?${query}`, signal);
  return (page?.items ?? []).map(toArticle);
}

/** `POST /api/articles`: the API assigns the id and returns the stored article. */
export async function createArticle(
  input: ArticleWrite,
  token: string,
  author: string,
): Promise<Article> {
  if (ARTICLES_DEMO) {
    const { demoSave } = await import('./demo/store');
    return toArticle(await demoSave(undefined, input, author));
  }
  return toArticle(await articleRequest<ArticleDto>('POST', '', input, token));
}

/** `PATCH /api/articles/:id`: owner only. */
export async function updateArticle(
  id: string,
  input: Partial<ArticleWrite>,
  token: string,
  author: string,
): Promise<Article> {
  if (ARTICLES_DEMO) {
    const { demoSave } = await import('./demo/store');
    return toArticle(await demoSave(id, input, author));
  }
  return toArticle(await articleRequest<ArticleDto>('PATCH', `/${encodeURIComponent(id)}`, input, token));
}

/** `DELETE /api/articles/:id`: owner only. The sharing post stays on chain. */
export async function deleteArticle(id: string, token: string): Promise<void> {
  if (ARTICLES_DEMO) {
    const { demoDelete } = await import('./demo/store');
    await demoDelete(id);
    return;
  }
  await articleRequest<void>('DELETE', `/${encodeURIComponent(id)}`, undefined, token);
}
