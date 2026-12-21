/** Drafts stay in this browser only. Nothing is sent anywhere until Publish. */
export type ArticleDraft = {
  title: string;
  body: string;
  /** Cover image reference (`ipfs:superhero:images:<cid>`). */
  cover: string | null;
  savedAt: string;
};

const draftKey = (author: string, articleId?: string) => `articles:draft:${author}:${articleId ?? 'new'}`;

export function readDraft(author: string, articleId?: string): ArticleDraft | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(draftKey(author, articleId)) ?? 'null');
    if (!value || typeof value.title !== 'string' || typeof value.body !== 'string') return null;
    return {
      title: value.title,
      body: value.body,
      cover: typeof value.cover === 'string' ? value.cover : null,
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

export function clearDraft(author: string, articleId?: string): void {
  try {
    window.localStorage.removeItem(draftKey(author, articleId));
  } catch { /* storage unavailable */ }
}
