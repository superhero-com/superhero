import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

// Alone in its file: i18next is one instance for the whole file, so the listeners of a copy of
// the hook that another test loaded would write the filter here too.
it('keeps the saved filter when the app starts in a language other than English', async () => {
  const saved = JSON.stringify({ ui: 'ru', filter: 'all' });
  localStorage.setItem('lng', 'ru');
  localStorage.setItem('postLanguageFilter', saved);
  let releaseCopy!: () => void;
  const heldCopy = new Promise<void>((resolve) => { releaseCopy = resolve; });
  vi.doMock('@/locales/ru.json', async (importOriginal) => {
    await heldCopy;
    return importOriginal();
  });
  vi.resetModules();

  const { default: i18n, startupSwitch } = await import('@/i18n');
  // In the app, too, the hook is there before the reader's language is.
  const { usePostLanguageFilter } = await import('../usePostLanguageFilter');
  const { result } = renderHook(() => usePostLanguageFilter());
  expect(i18n.language).toBe('en');
  expect(result.current).toMatchObject({ uiLanguage: 'ru', filter: 'all' });
  await act(async () => {
    releaseCopy();
    await startupSwitch;
  });

  expect(i18n.language).toBe('ru');
  expect(result.current).toMatchObject({ uiLanguage: 'ru', filter: 'all' });
  expect(localStorage.getItem('postLanguageFilter')).toBe(saved);
});
