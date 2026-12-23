import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  beforeAll, beforeEach, expect, it, vi,
} from 'vitest';
import i18n, { changeLanguage } from '@/i18n';
import LanguageSwitcher from '../LanguageSwitcher';

const arabic = vi.hoisted(() => {
  let release!: () => void;
  return { held: new Promise<void>((resolve) => { release = resolve; }), release: () => release() };
});
vi.mock('@/locales/ar.json', async (importOriginal) => {
  await arabic.held;
  return importOriginal();
});
vi.mock('@/locales/ru.json', () => { throw new Error('Chunk gone'); });

// jsdom has none, and the list calls it.
beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
beforeEach(() => changeLanguage('en'));

const switcher = () => screen.getByRole('combobox', { hidden: true });

async function pick(language: string) {
  fireEvent.keyDown(switcher(), { key: 'Enter' });
  const option = await screen.findByRole('option', { name: new RegExp(language) });
  await act(async () => { fireEvent.keyDown(option, { key: 'Enter' }); });
}

it('shows the new language at once, so picking the old one again cancels the switch', async () => {
  render(<LanguageSwitcher />);
  await pick('العربية');
  expect(switcher()).toHaveTextContent('العربية');
  expect(i18n.language).toBe('en');

  await pick('English');
  expect(switcher()).toHaveTextContent('English');
  await act(async () => { arabic.release(); });
  await waitFor(() => expect(i18n.hasResourceBundle('ar', 'translation')).toBe(true));

  expect(i18n.language).toBe('en');
  expect(switcher()).toHaveTextContent('English');
  expect(localStorage.getItem('lng')).toBe('en');
});

it('goes back to the old language and says so when the new one fails to load', async () => {
  render(<LanguageSwitcher />);
  await pick('Русский');

  expect(await screen.findByRole('alert'))
    .toHaveTextContent("Couldn't load this language. Reload the page.");
  expect(switcher()).toHaveTextContent('English');
  expect(i18n.language).toBe('en');
});
