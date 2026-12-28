import { describe, expect, it } from 'vitest';
import en from '../locales/en.json';
import ru from '../locales/ru.json';
import ar from '../locales/ar.json';
import zh from '../locales/zh.json';
import shorts from '../features/shorts/locales/en.json';

// Check displayed text only. Data fields and translation keys still use the API vocabulary.
// The Terms and Privacy Policy are outside this product copy check.
function mismatches(data: unknown, pattern: RegExp, path = ''): string[] {
  if (path === 'common.views.terms' || path === 'common.views.privacy') return [];
  if (typeof data === 'string') return pattern.test(data) ? [path] : [];
  if (!data || typeof data !== 'object') return [];
  return Object.entries(data).flatMap(([key, item]) => (
    mismatches(item, pattern, path ? `${path}.${key}` : key)
  ));
}

describe('Superhero product wording', () => {
  it('uses coin, token and change labels in place of financial shorthand', () => {
    const retired = /\b(money|profits?|profitable|returns?|ROI|PnL|P[&/]L|AUM|MDD|AE tokens?|trend tokens?|investments?)\b/i;
    expect(mismatches({ ...en, shorts }, retired)).toEqual([]);
  });

  it.each([
    ['Russian', ru, /прибыл[ьи]|доходност|деньги|денег|инвестици/i],
    ['Arabic', ar, /أرباح|العائد|استثمار|أموال|رموز AE\b/i],
    ['Chinese', zh, /盈利|盈亏|获利|利润|回报|投资|收益|AE 代币|钱(?!包)/],
  ] as const)('uses the same terminology in %s', (_name, locale, pattern) => {
    expect(mismatches(locale, pattern)).toEqual([]);
  });
});
