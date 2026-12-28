import { expect, it } from 'vitest';
import ar from '../locales/ar.json';
import en from '../locales/en.json';
import ru from '../locales/ru.json';
import zh from '../locales/zh.json';

const singular = (copy: object) => Object.keys(copy).filter((key) => !key.startsWith('noticeMany_')).sort();
const variables = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort();

it.each(Object.entries({ ar, ru, zh }))('%s says everything English does', (_language, copy) => {
  expect(singular(copy)).toEqual(singular(en));
  singular(en).forEach((key) => {
    expect(variables(copy[key as keyof typeof copy]), key)
      .toEqual(variables(en[key as keyof typeof en]));
  });
});

it('has every plural form of each language', () => {
  Object.entries({
    en, ar, ru, zh,
  }).forEach(([language, copy]) => {
    const forms = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
    forms.forEach((form) => expect(copy).toHaveProperty(`noticeMany_${form}`));
  });
});
