export const TITLE_MAX = 120;
/** Matches the API cap proposed in the plan. */
export const BODY_MAX_BYTES = 100_000;

export const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const COVER_MAX_BYTES = 10 * 1024 * 1024;
export const COVER_MIN_WIDTH = 600;
/** Cover crop: the share-card shape (1.91:1), exported at this size or smaller. */
export const COVER_ASPECT = 1.91;
export const COVER_WIDTH = 1910;
export const COVER_HEIGHT = 1000;

export type EditorIntent = 'draft' | 'publish';
export type EditorErrors = { title?: string; body?: string };

/** Translation keys for what is missing before a draft can be saved or an article published. */
export function validateArticle(
  values: { title: string; body: string },
  intent: EditorIntent,
): EditorErrors {
  const errors: EditorErrors = {};
  const title = values.title.trim();
  if (!title) errors.title = 'articles.editor.titleRequired';
  else if (title.length > TITLE_MAX) errors.title = 'articles.editor.titleTooLong';
  if (new TextEncoder().encode(values.body).length > BODY_MAX_BYTES) errors.body = 'articles.editor.bodyTooLong';
  else if (intent === 'publish' && !values.body.trim()) errors.body = 'articles.editor.bodyRequired';
  return errors;
}

export type CoverFileError = { key: string; values?: Record<string, string | number> };

/** Checks a picked cover before it is decoded. */
export function coverFileError(file: File): CoverFileError | null {
  if (!COVER_TYPES.includes(file.type)) return { key: 'articles.editor.coverWrongType' };
  if (!file.size || file.size > COVER_MAX_BYTES) {
    return { key: 'articles.editor.coverTooLarge', values: { size: (file.size / 1024 / 1024).toFixed(1) } };
  }
  return null;
}

/** Checks the decoded image size. */
export function coverDimensionsError(width: number, height: number): CoverFileError | null {
  if (width < COVER_MIN_WIDTH || height < Math.round(COVER_MIN_WIDTH / COVER_ASPECT)) {
    return { key: 'articles.editor.coverTooSmall', values: { width: COVER_MIN_WIDTH } };
  }
  if (width > 8192 || height > 8192 || width * height > 24_000_000) return { key: 'articles.editor.coverTooBig' };
  return null;
}

export function wordCount(markdown: string): number {
  return markdown.replace(/[#>*_`~-]/g, ' ').split(/\s+/).filter(Boolean).length;
}
