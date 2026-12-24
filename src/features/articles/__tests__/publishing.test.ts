import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { pinArticleDocument } from '../api';

const cid = `bafy${'b'.repeat(55)}`;
const reference = `ipfs:superhero:articles:${cid}`;
const cover = `ipfs:superhero:images:bafy${'a'.repeat(55)}`;
const input = {
  title: 'A   title',
  body: '# Heading\n\n **Hello** [reader](https://example.org) <b>again</b>.',
  language: 'en',
  cover,
  supersedes: '1_v3',
};
const document = {
  cid, reference, content: 'A title\n\nHello reader again.', media: [reference, cover, 'article-edit:1_v3'],
};

afterEach(() => vi.unstubAllGlobals());

describe('publishing an article', () => {
  it('accepts the canonical preview and an exact cover and edit marker', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(document)));
    await expect(pinArticleDocument(input, 'session')).resolves.toEqual(document);
  });

  it.each([
    { cid: 'different' },
    { content: 'Other title' },
    { media: [reference, 'article-edit:1_v3'] },
    { media: [reference, cover, 'article-edit:2_v3'] },
    { media: [...document.media, 'comment:2_v3'] },
  ])('rejects mismatched post fields before signing %j', async (fields) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...document, ...fields })));
    await expect(pinArticleDocument(input, 'session')).rejects.toThrow('Invalid article document');
  });
});
