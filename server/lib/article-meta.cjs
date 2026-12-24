/* Head tags for an article page. Not in netlify/edge-functions/seo.ts: Netlify only hosts deploy
 * previews. */
const { stripTokenTagEnvelopes } = require('./token-tag.cjs');

const ARTICLE_PATH = /^\/articles\/(\d{1,20}_v3)\/?$/;
// Every visitor waits for this before the page is sent.
const TIMEOUT_MS = 3000;

// The summary, not the article itself: that one reads IPFS and can take 20 seconds.
async function fetchSummary(api, id) {
  try {
    const response = await fetch(`${api}/api/articles/${id}/summary`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** Null for any path that is not an article. */
async function articleMeta(pathname, origin, { api, absolutize, truncate }) {
  const id = pathname.match(ARTICLE_PATH)?.[1];
  if (!id) return null;
  const fallback = {
    title: 'Article – Superhero',
    canonical: `${origin}/articles/${id}`,
    ogImage: `${origin}/og-default.png`,
    ogType: 'article',
  };
  const article = await fetchSummary(api, id);
  if (!article) return fallback;
  const text = (value) => stripTokenTagEnvelopes(String(value || '')).replace(/\s+/g, ' ').trim();
  const title = truncate(text(article.title), 120);
  const description = truncate(text(article.excerpt), 200)
    || 'Read the article on Superhero, the crypto social network.';
  const cover = absolutize(article.cover, origin);
  return {
    ...fallback,
    title: `${title || 'Article'} – Superhero`,
    description,
    // An edit's own id opens the original article.
    canonical: `${origin}/articles/${article.id || id}`,
    ogImage: cover || fallback.ogImage,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: title || 'Article',
      description,
      datePublished: article.published_at,
      dateModified: article.updated_at || article.published_at,
      author: {
        '@type': 'Person',
        name: article.author_name || article.author_address,
        identifier: article.author_address,
      },
      image: cover ? [cover] : undefined,
    },
  };
}

/** An edited article's post keeps its first text, cover and date: this puts in the newest. */
function newestArticlePost(post) {
  const article = post?.article;
  if (!article?.edited) return post;
  return {
    ...post,
    content: [article.title, article.excerpt].filter(Boolean).join('\n\n'),
    media: article.cover ? [article.cover] : [],
    updated_at: article.updated_at,
  };
}

module.exports = { articleMeta, newestArticlePost };
