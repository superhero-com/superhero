/** Stays in this browser until Publish, except its images: they are uploaded once added. */
export type DraftText = {
  title: string;
  body: string;
  /** Cover image reference (`ipfs:superhero:images:<cid>`). */
  cover: string | null;
};

/** A published version of an article: its document and when it was posted. */
export type ArticleVersion = { reference: string; time: number };

export type ArticleDraft = DraftText & {
  /** The published version it started from. A new article has none. */
  base?: ArticleVersion;
  savedAt: string;
};

export const sameText = (a: DraftText, b: DraftText) => (
  a.title === b.title && a.body === b.body && a.cover === b.cover
);

const draftKey = (author: string, articleId?: string) => `articles:draft:${author}:${articleId ?? 'new'}`;

export function readDraft(author: string, articleId?: string): ArticleDraft | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(draftKey(author, articleId)) ?? 'null');
    if (!value || typeof value.title !== 'string' || typeof value.body !== 'string') return null;
    const { reference, time } = value.base ?? {};
    return {
      title: value.title,
      body: value.body,
      cover: typeof value.cover === 'string' ? value.cover : null,
      base: typeof reference === 'string' && typeof time === 'number' ? { reference, time } : undefined,
      savedAt: typeof value.savedAt === 'string' ? value.savedAt : '',
    };
  } catch {
    return null;
  }
}

export function writeDraft(author: string, articleId: string | undefined, draft: Omit<ArticleDraft, 'savedAt'>): void {
  window.localStorage.setItem(
    draftKey(author, articleId),
    JSON.stringify({ ...draft, savedAt: new Date().toISOString() }),
  );
}

/** Removes the draft with this `text`; one that another tab has saved since stays. */
export function clearDraft(author: string, articleId: string | undefined, text: DraftText): void {
  const saved = readDraft(author, articleId);
  if (!saved || !sameText(saved, text)) return;
  try {
    window.localStorage.removeItem(draftKey(author, articleId));
  } catch { /* storage unavailable */ }
}
