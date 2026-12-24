/* What a shared article link shows. The page waits for this lookup, so its URL and its time limit
 * matter as much as the tags. */

// `describe`/`it`/`expect`/`vi` come from vitest's globals (see vite.config.ts `test.globals: true`).
const { articleMeta, newestArticlePost } = require('../article-meta.cjs');

const ORIGIN = 'https://superhero.com';
const helpers = {
  api: 'https://api.example',
  absolutize: (value) => (value ? `https://images.example/${value}` : undefined),
  truncate: (value, max) => value.slice(0, max),
};
const summary = {
  id: '4_v3',
  title: 'New #AE{mode=advanced} title',
  excerpt: 'First\n\nlines',
  cover: 'cover',
  author_address: 'ak_writer',
  author_name: null,
  published_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-02T10:00:00.000Z',
};
const answer = (implementation) => {
  const fetchMock = vi.fn(implementation);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('previews the newest version, from the summary and within 3 seconds', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const fetchMock = answer(async () => Response.json(summary));

  // 5_v3 is an edit of 4_v3.
  expect(await articleMeta('/articles/5_v3', ORIGIN, helpers)).toMatchObject({
    title: 'New #AE title – Superhero',
    description: 'First lines',
    canonical: `${ORIGIN}/articles/4_v3`,
    ogImage: 'https://images.example/cover',
    ogType: 'article',
    jsonLd: {
      '@type': 'Article',
      headline: 'New #AE title',
      dateModified: summary.updated_at,
      author: { name: 'ak_writer', identifier: 'ak_writer' },
      image: ['https://images.example/cover'],
    },
  });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://api.example/api/articles/5_v3/summary']);
  expect(timeout).toHaveBeenCalledWith(3000);
  expect(fetchMock.mock.calls[0][1].signal).toBe(timeout.mock.results[0].value);
});

it('uses the default image without a cover', async () => {
  answer(async () => Response.json({ ...summary, cover: null, excerpt: '' }));
  const meta = await articleMeta('/articles/4_v3/', ORIGIN, helpers);
  expect(meta.ogImage).toBe(`${ORIGIN}/og-default.png`);
  expect(meta.description).toMatch(/Read the article/);
  expect(meta.jsonLd.image).toBeUndefined();
});

it.each([
  ['is unknown', async () => new Response('{}', { status: 404 })],
  ['takes too long', async () => { throw new DOMException('timeout', 'TimeoutError'); }],
])('falls back to a plain title when the article %s', async (_case, implementation) => {
  answer(implementation);
  expect(await articleMeta('/articles/5_v3', ORIGIN, helpers)).toEqual({
    title: 'Article – Superhero',
    canonical: `${ORIGIN}/articles/5_v3`,
    ogImage: `${ORIGIN}/og-default.png`,
    ogType: 'article',
  });
});

it.each(['/articles', '/articles/new', '/articles/5_v3/edit', '/post/5_v3', '/articles/..%2Fposts'])(
  'asks for no article on %s',
  async (path) => {
    const fetchMock = answer(async () => Response.json(summary));
    expect(await articleMeta(path, ORIGIN, helpers)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it('gives the post of an edited article its newest text, cover and date', () => {
  const post = {
    id: '4_v3', content: 'Old title', media: ['document', 'old-cover'], created_at: '2026-12-01T10:00:00.000Z',
  };
  const article = {
    title: 'New title', excerpt: 'New lines', cover: 'cover', updated_at: '2026-12-02T10:00:00.000Z', edited: true,
  };
  expect(newestArticlePost({ ...post, article })).toMatchObject({
    content: 'New title\n\nNew lines', media: ['cover'], created_at: post.created_at, updated_at: article.updated_at,
  });
  expect(newestArticlePost({ ...post, article: { ...article, excerpt: '', cover: null } }))
    .toMatchObject({ content: 'New title', media: [] });
});

it.each([
  ['an article nobody edited', { content: 'Text', article: { title: 'Text', edited: false } }],
  ['an edit the API rejected', { content: 'Text', article: null }],
  ['any other post', { content: 'Text' }],
  ['a missing post', null],
])('leaves %s as it is', (_case, post) => {
  expect(newestArticlePost(post)).toBe(post);
});
