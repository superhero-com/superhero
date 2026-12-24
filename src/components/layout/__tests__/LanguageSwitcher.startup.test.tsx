import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import {
  beforeEach, expect, it, vi,
} from 'vitest';

let i18n: typeof import('@/i18n');
let LanguageSwitcher: typeof import('../LanguageSwitcher').default;
let arabic: { arrive: () => void; fail: () => void };

/** A page that has started in English, because the Arabic the reader saved is still loading. */
beforeEach(async () => {
  // jsdom has none, and the list calls it.
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.setItem('lng', 'ar');
  const arrives = new Promise<boolean>((resolve) => {
    arabic = { arrive: () => resolve(true), fail: () => resolve(false) };
  });
  vi.doMock('@/locales/ar.json', async (importOriginal) => {
    if (!await arrives) throw new Error('Connection lost');
    return importOriginal();
  });
  vi.resetModules();
  i18n = await import('@/i18n');
  ({ default: LanguageSwitcher } = await import('../LanguageSwitcher'));
  render(<LanguageSwitcher />);
});

const switchers = () => screen.getAllByRole('combobox', { hidden: true });
const switcher = () => switchers()[0];

async function pick(language: string) {
  fireEvent.keyDown(switcher(), { key: 'Enter' });
  const option = await screen.findByRole('option', { name: new RegExp(language) });
  await act(async () => { fireEvent.keyDown(option, { key: 'Enter' }); });
}

const settle = (outcome: () => void) => act(async () => {
  outcome();
  await i18n.startupSwitch;
});

it('shows the language that is still loading, then the page switches to it', async () => {
  expect(switcher()).toHaveTextContent('العربية');
  expect(i18n.default.language).toBe('en');

  await settle(arabic.arrive);

  expect(i18n.default.language).toBe('ar');
  expect(switcher()).toHaveTextContent('العربية');
});

it('stays in English once the reader picks it, in both headers', async () => {
  render(<LanguageSwitcher variant="compact" />);
  const names = () => switchers().map((element) => element.getAttribute('aria-label'));
  await pick('English');
  expect(names()).toEqual(['Language / Script: English', 'Language / Script: English']);

  await settle(arabic.arrive);

  expect(i18n.default.language).toBe('en');
  expect(names()).toEqual(['Language / Script: English', 'Language / Script: English']);
  expect(localStorage.getItem('lng')).toBe('en');
});

it('goes back to English and says so when the language fails to load after all', async () => {
  await settle(arabic.fail);

  expect(switcher()).toHaveTextContent('English');
  expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load this language.");
});
