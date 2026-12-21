import { Suspense } from 'react';
import { act, render, screen } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, useRoutes } from 'react-router-dom';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import i18n, { changeLanguage } from '@/i18n';
import { ShortsApiError } from '../api';
import ar from '../locales/ar.json';
import en from '../locales/en.json';
import ru from '../locales/ru.json';
import zh from '../locales/zh.json';
import { shortsContractPolicy } from '../shorts-contract-policy';
import {
  formatDuration, formatTimeAgo, languageLabel, topicLabel,
} from '../shorts-format';
import { canonicalShortsRelease } from '../shorts-release';
import { errorText, ShortsError, showText } from '../shorts-text';
import { uploadSizeText } from '../shorts-upload-policy';
import { ShortsViewer } from '../shorts-viewer';
import releaseVector from './shorts-release-vector.fixture.json';

vi.mock('../use-shorts', () => ({
  useShorts: () => ({
    tab: 'feed', feed: [], feedReady: true, topic: 'All', walletRecovery: {},
  }),
}));
vi.mock('../shorts-wallet-recovery', () => ({ ShortsWalletRecovery: () => null }));

type Tree = { [key: string]: string | Tree };
const PLURAL = /_(zero|one|two|few|many|other)$/;
const flat = (tree: Tree, prefix = ''): [string, string][] => Object.entries(tree).flatMap(([key, value]) => (
  typeof value === 'string' ? [[prefix + key, value] as [string, string]] : flat(value, `${prefix}${key}.`)
));
const english = flat(en);
const placeholders = (text?: string) => [...new Set(text?.match(/\{\{\w+\}\}/g))].sort();

afterEach(() => changeLanguage('en'));

describe.each(Object.entries({
  ar, en, ru, zh,
}))('Shorts copy in %s', (code, locale) => {
  const strings = new Map(flat(locale));

  it('has every string, with each plural form the language needs', () => {
    const { pluralCategories } = new Intl.PluralRules(code).resolvedOptions();
    const expected = new Set(english.flatMap(([key]) => (
      PLURAL.test(key) ? pluralCategories.map((form) => key.replace(PLURAL, `_${form}`)) : [key]
    )));
    expect([...strings.keys()].sort()).toEqual([...expected].sort());
  });

  it('fills in the same values as the English string', () => {
    english.filter(([key]) => !PLURAL.test(key) || key.endsWith('_other')).forEach(([key, text]) => {
      expect([key, placeholders(strings.get(key))]).toEqual([key, placeholders(text)]);
    });
  });
});

it('loads its copy with the route', async () => {
  i18n.removeResourceBundle('en', 'shorts');
  const { routes } = await import('@/routes');
  const Page = () => useRoutes(routes);
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={['/shorts']}>
        <Suspense><Page /></Suspense>
      </MemoryRouter>
    </HelmetProvider>,
  );
  expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent(en.empty.noneTitle);
}, 30_000);

describe('Shorts in another language', () => {
  it('switches the open viewer without a reload', async () => {
    const noop = () => undefined;
    render(
      <MemoryRouter>
        <ShortsViewer
          feed={[]}
          topics={['All']}
          topic="All"
          onTopic={noop}
          onLike={noop}
          onReport={noop}
          onStudio={noop}
          onUpload={noop}
          busy={false}
          suspended={false}
          ready
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Shorts');
    await act(async () => { await changeLanguage('ru'); });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(ru.viewer.title);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(ru.empty.noneTitle);
    // The product name stays in English; nothing else may.
    expect(document.body.textContent?.replaceAll('Shorts', '')).not.toMatch(/[a-z]{2,}/i);
  });

  it('formats durations and ages in the app language', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 2), toFake: ['Date'] });
    expect([formatDuration(5), formatDuration(90), formatDuration(5400)]).toEqual(['5s', '1.5 min', '1.5 h']);
    expect(formatTimeAgo(Date.now() - 120_000)).toBe('2 minutes ago');
    expect(formatTimeAgo(Date.now() - 30_000)).toBe('now');
    expect(formatTimeAgo(Date.now() + 5_000)).toBe('now');
    expect(formatTimeAgo(Date.now() - 47 * 3600_000)).toBe('1 day ago');
    await changeLanguage('ru');
    expect(formatDuration(90)).toBe('1,5 мин');
    expect(formatTimeAgo(Date.now() - 120_000)).toBe('2 минуты назад');
  });

  it('shows a stored error in the language of the moment', async () => {
    const limit = errorText(new ShortsError('errors.uploadLimit', { limit: uploadSizeText(1500000) }));
    const server = errorText(new ShortsApiError('Upload capacity reached. Try again later.', 409));
    const other = errorText(new ShortsApiError('A new server message', 503));
    const offline = errorText(new TypeError('Failed to fetch'));
    expect(showText(limit)).toContain('1.5 MB');
    // The server's own words are the most precise ones, but they are English.
    expect(showText(server)).toBe('Upload capacity reached. Try again later.');
    expect(showText(other)).toBe('A new server message');
    await changeLanguage('ru');
    expect(showText(limit)).toContain('1,5 МБ');
    expect(showText(server)).toBe(ru.errors.api.uploadCapacity);
    expect(showText(other)).toBe(ru.errors.api.unavailable);
    expect(showText(offline)).toBe(ru.errors.checkConnection);
  });

  it('shows a topic or language it does not know under its own name', async () => {
    await changeLanguage('ru');
    expect(topicLabel('Music')).toBe(ru.topics.Music);
    expect(topicLabel('Cooking')).toBe('Cooking');
    expect(languageLabel('pt')).toBe('pt');
  });

  it.each([
    [403, 'Too many pending sign-in requests; wait for existing challenges to expire', ru.errors.api.tooManySignIns],
    [400, 'Video exceeds the current upload limit', ru.errors.fileOutsideLimit],
    [409, 'Upload storage capacity reached. Existing uploads are saved', ru.errors.api.uploadStorageFull],
    [400, 'Invalid upload request', ru.errors.requestFailed.replace('{{status}}', '400')],
  ])('translates API error %s: %s', async (status, message, translated) => {
    const text = errorText(new ShortsApiError(message, status));
    expect(showText(text)).toBe(message);
    await changeLanguage('ru');
    expect(showText(text)).toBe(translated);
  });

  it.each([
    ['Invalid Shorts release endpoint.', () => canonicalShortsRelease({ ...releaseVector.release, node: 'invalid' })],
    ['Invalid Shorts contract configuration', () => shortsContractPolicy([], 2)],
  ])('preserves "%s" in English and translates the release error', async (englishMessage, validate) => {
    expect(validate).toThrow(englishMessage);
    await changeLanguage('ru');
    expect(validate).toThrow(ru.errors.releaseCheckFailed);
  });
});
