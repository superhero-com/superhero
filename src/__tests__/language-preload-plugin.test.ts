/** Tests for scripts/vite-language-preload.mjs, which explains what the script is for. */
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { languageFiles, preloadScript } from '../../scripts/vite-language-preload.mjs';

describe('languageFiles', () => {
  it('takes the interface languages, but not English or the copy of one route', () => {
    expect(languageFiles({
      'assets/main.js': { fileName: 'assets/main.js', moduleIds: ['/repo/src/locales/en.json'] },
      'assets/ru.js': { fileName: 'assets/ru.js', moduleIds: ['/repo/src/locales/ru.json'] },
      'assets/ar.js': { fileName: 'assets/ar.js', moduleIds: ['C:\\repo\\src\\locales\\ar.json'] },
      'assets/ru-shorts.js': {
        fileName: 'assets/ru-shorts.js', moduleIds: ['/repo/src/features/shorts/locales/ru.json'],
      },
      'assets/main.css': { fileName: 'assets/main.css' },
    })).toEqual([['ru', '/assets/ru.js'], ['ar', '/assets/ar.js']]);
  });
});

describe('preloadScript', () => {
  function run(browserLanguage: string, getItem: () => string | null) {
    const added: { rel?: string; href?: string }[] = [];
    runInNewContext(preloadScript([['ru', '/assets/ru.js'], ['ar', '/assets/ar.js']]), {
      navigator: { language: browserLanguage },
      localStorage: { getItem },
      document: {
        createElement: () => ({}),
        head: { appendChild: (link: object) => added.push(link) },
      },
    });
    return added;
  }

  it.each([
    ['the saved language', 'en-US', 'ru', '/assets/ru.js'],
    ["the browser's when none is saved", 'AR_sa', null, '/assets/ar.js'],
    ['nothing for English', 'ru-RU', 'en', undefined],
    ['nothing for an unsupported language', 'en-US', 'constructor', undefined],
  ])('asks for %s', (_, browserLanguage, saved, file) => {
    expect(run(browserLanguage, () => saved))
      .toEqual(file ? [{ rel: 'modulepreload', href: file }] : []);
  });

  it("asks for the browser's language when storage is blocked", () => {
    expect(run('ru-RU', () => { throw new Error('Blocked'); }))
      .toEqual([{ rel: 'modulepreload', href: '/assets/ru.js' }]);
  });
});
