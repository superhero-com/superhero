import { describe, expect, it } from 'vitest';
import {
  coverDimensionsError, coverFileError, TITLE_MAX, validateArticle,
} from '../editor-rules';
import { articleFromPost } from '../api';

describe('article editor rules', () => {
  it('needs a title for a draft and a body to publish', () => {
    expect(validateArticle({ title: ' ', body: '' }, 'draft')).toEqual({ title: 'articles.editor.titleRequired' });
    expect(validateArticle({ title: 'A', body: '' }, 'draft')).toEqual({});
    expect(validateArticle({ title: 'A', body: '  ' }, 'publish')).toEqual({ body: 'articles.editor.bodyRequired' });
    expect(validateArticle({ title: 'x'.repeat(TITLE_MAX + 1), body: 'b' }, 'publish')).toEqual({ title: 'articles.editor.titleTooLong' });
  });

  it('caps the body at 100 KB of UTF-8', () => {
    expect(validateArticle({ title: 'A', body: 'é'.repeat(50_001) }, 'draft')).toEqual({ body: 'articles.editor.bodyTooLong' });
  });

  it('checks cover type, bytes and size', () => {
    const make = (type: string, size: number) => Object.defineProperty(new File(['x'], 'f', { type }), 'size', { value: size });
    expect(coverFileError(make('image/gif', 10))?.key).toBe('articles.editor.coverWrongType');
    expect(coverFileError(make('image/webp', 11 * 1024 * 1024))?.key).toBe('articles.editor.coverTooLarge');
    expect(coverFileError(make('image/png', 10))).toBeNull();
    expect(coverDimensionsError(599, 400)?.key).toBe('articles.editor.coverTooSmall');
    expect(coverDimensionsError(9000, 1000)?.key).toBe('articles.editor.coverTooBig');
    expect(coverDimensionsError(1200, 628)).toBeNull();
  });

  it('reads an article card from a post that carries the document reference', () => {
    const reference = `ipfs:superhero:articles:bafy${'a'.repeat(55)}`;
    const cover = `ipfs:superhero:images:bafy${'c'.repeat(55)}`;
    const post = {
      id: '12_v3', content: 'Hello\n\nFirst lines', sender_address: 'ak_w', created_at: '2026-12-21T00:00:00.000Z',
    };
    expect(articleFromPost({ ...post, media: [reference, cover] })).toMatchObject({
      id: '12_v3', postId: '12_v3', title: 'Hello', excerpt: 'First lines', cover, reference, authorAddress: 'ak_w',
    });
    expect(articleFromPost({ ...post, id: '15_v3', media: [reference, 'article-edit:12_v3'] })).toMatchObject({
      id: '12_v3', postId: '12_v3', edited: true, updatedAt: post.created_at,
    });
    expect(articleFromPost({ ...post, media: [cover] })).toBeNull();
    expect(articleFromPost({ ...post, media: ['ipfs:superhero:articles:nope'] })).toBeNull();
  });
});
