import type { ArticleDto, ArticleWrite } from '../types';
import { excerptFromMarkdown, readingMinutes } from '../reading-time';
import { DEMO_ARTICLES, DEMO_UPLOAD_STEP_MS } from './fixtures';

// Dev-server stand-in for the articles API (VITE_ARTICLES_DEMO=1). Edits live in this tab only.
let articles: ArticleDto[] = [...DEMO_ARTICLES];

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function demoList(): ArticleDto[] {
  return articles;
}

function slug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `${base || 'article'}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function demoSave(
  id: string | undefined,
  input: Partial<ArticleWrite>,
  author: string,
): Promise<ArticleDto> {
  await wait(DEMO_UPLOAD_STEP_MS);
  const existing = id ? articles.find((item) => item.id === id) : undefined;
  if (id && !existing) throw new Error('Article not found');
  if (existing && existing.author_address !== author) throw new Error('Only the writer can change this article.');
  const body = input.body ?? existing?.body ?? '';
  const next: ArticleDto = {
    ...(existing ?? { id: slug(input.title ?? ''), author_address: author, published_at: new Date().toISOString() }),
    ...(input.cover_url !== undefined ? { cover_url: input.cover_url } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.post_id ? { post_id: input.post_id } : {}),
    title: input.title ?? existing?.title ?? '',
    body,
    excerpt: excerptFromMarkdown(body),
    reading_minutes: readingMinutes(body),
  };
  if (input.status === 'published' && existing?.status !== 'published') next.published_at = new Date().toISOString();
  articles = existing
    ? articles.map((item) => (item.id === next.id ? next : item))
    : [next, ...articles];
  return next;
}

export async function demoDelete(id: string): Promise<void> {
  await wait(DEMO_UPLOAD_STEP_MS);
  articles = articles.filter((item) => item.id !== id);
}

/** Walks the same stages as the real cover upload, then serves the cropped image locally. */
export async function demoUploadCover(file: Blob, onStage: (stage: 'uploading' | 'processing') => void, signal?: AbortSignal) {
  onStage('uploading');
  await wait(DEMO_UPLOAD_STEP_MS);
  signal?.throwIfAborted();
  onStage('processing');
  await wait(DEMO_UPLOAD_STEP_MS);
  signal?.throwIfAborted();
  return URL.createObjectURL(file);
}
