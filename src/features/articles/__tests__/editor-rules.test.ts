import { describe, expect, it } from 'vitest';
import {
  coverDimensionsError, coverFileError, TITLE_MAX, validateArticle,
} from '../editor-rules';
import { articleShareText } from '../share-post';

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

  it('shares the title and the article link, which the feed turns into a card', () => {
    expect(articleShareText(' Hello ', 'hello-1', 'https://superhero.com')).toBe('Hello\n\nhttps://superhero.com/articles/hello-1');
  });
});
