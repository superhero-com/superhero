export const ARTICLE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ARTICLE_PATH = /^\/articles\/([A-Za-z0-9_-]{1,64})\/?$/;
const SUPERHERO_HOSTS = ['superhero.com', 'www.superhero.com'];

export const articlePath = (id: string) => `/articles/${encodeURIComponent(id)}`;

function ownHosts(): string[] {
  const host = typeof window !== 'undefined' ? window.location.host : '';
  return host ? [...SUPERHERO_HOSTS, host] : SUPERHERO_HOSTS;
}

/** Article id from a Superhero article link, or null for any other URL. */
export function articleIdFromUrl(raw: string): string | null {
  const url = raw.replace(/[.,;:!?'")]+$/, '');
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  if (!ownHosts().includes(parsed.host.toLowerCase())) return null;
  return parsed.pathname.match(ARTICLE_PATH)?.[1] ?? null;
}
