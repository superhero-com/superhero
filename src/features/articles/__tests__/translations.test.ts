import { expect, it } from 'vitest';
import ar from '@/locales/ar.json';
import en from '@/locales/en.json';
import ru from '@/locales/ru.json';
import zh from '@/locales/zh.json';

/** Languages differ in how many plural forms a text has, so those count as one key. */
const keysOf = (copy: object, path = ''): string[] => [...new Set(
  Object.entries(copy).flatMap(([key, value]) => (
    typeof value === 'object' ? keysOf(value, `${path}${key}.`)
      : [`${path}${key.replace(/_(zero|one|two|few|many|other)$/, '')}`]
  )),
)].sort();

it.each([['ru', ru], ['ar', ar], ['zh', zh]])('has every article text in %s', (_language, copy) => {
  expect(keysOf(copy.social.articles)).toEqual(keysOf(en.social.articles));
});
