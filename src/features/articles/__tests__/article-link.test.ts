import { describe, expect, it } from 'vitest';
import { articleIdFromUrl, articlePath } from '../article-link';
import { excerptFromMarkdown, readingMinutes } from '../reading-time';

describe('articleIdFromUrl', () => {
  it('reads the id from superhero.com and same-origin article links', () => {
    expect(articleIdFromUrl('https://superhero.com/articles/free-to-read')).toBe('free-to-read');
    expect(articleIdFromUrl('https://www.superhero.com/articles/abc_123/')).toBe('abc_123');
    expect(articleIdFromUrl(`${window.location.origin}/articles/local-1`)).toBe('local-1');
    expect(articleIdFromUrl('https://superhero.com/articles/free-to-read).')).toBe('free-to-read');
  });

  it('ignores other sites, other paths and odd ids', () => {
    expect(articleIdFromUrl('https://evil.example/articles/free-to-read')).toBeNull();
    expect(articleIdFromUrl('https://superhero.com.evil.example/articles/x')).toBeNull();
    expect(articleIdFromUrl('https://superhero.com/post/123')).toBeNull();
    expect(articleIdFromUrl('https://superhero.com/articles/a/b')).toBeNull();
    expect(articleIdFromUrl('https://superhero.com/articles/%3Cscript%3E')).toBeNull();
    expect(articleIdFromUrl(['javascript', 'alert(1)'].join(':'))).toBeNull();
  });

  it('builds the reader path', () => {
    expect(articlePath('free-to-read')).toBe('/articles/free-to-read');
  });
});

describe('reading time and excerpt', () => {
  it('counts about 200 words a minute, at least one', () => {
    expect(readingMinutes('short')).toBe(1);
    expect(readingMinutes(Array(1000).fill('word').join(' '))).toBe(5);
    expect(readingMinutes(`\`\`\`\n${Array(2000).fill('code').join(' ')}\n\`\`\`\nhi`)).toBe(1);
  });

  it('takes the first text paragraph as plain text', () => {
    expect(excerptFromMarkdown('# Title\n\nFirst **bold** [link](https://x.y) here.\n\nSecond.')).toBe('First bold link here.');
    expect(excerptFromMarkdown(`${'a'.repeat(300)}`, 10)).toBe('aaaaaaaaa…');
  });
});
