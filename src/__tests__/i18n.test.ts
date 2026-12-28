import { act, renderHook } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import i18n, { changeLanguage, SUPPORTED_LANGUAGES, toSupportedLanguage } from '../i18n';

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock('../locales/ar.json');
  vi.doUnmock('../features/shorts/locales/ru.json');
  vi.doUnmock('../features/shorts/locales/zh.json');
  await changeLanguage('en');
});

describe('supported interface languages', () => {
  it('offers the four native scripts in the agreed order', () => {
    expect(SUPPORTED_LANGUAGES.map(({ code, label }) => [code, label])).toEqual([
      ['ru', 'Русский'], ['ar', 'العربية'], ['en', 'English'], ['zh', '中文'],
    ]);
  });

  it.each([
    ['en-US', 'en'], ['zh-Hans-CN', 'zh'], ['AR_sa', 'ar'], ['ru-RU', 'ru'],
    ['de', 'en'], ['fr', 'en'], ['constructor', 'en'], [null, 'en'],
  ])('normalizes %s to %s', (language, expected) => {
    expect(toSupportedLanguage(language)).toBe(expected);
  });

  it('persists the selection and restores LTR after Arabic', async () => {
    await changeLanguage('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem('lng')).toBe('ar');
    expect(i18n.t('common.nav.home')).toBe('المنشورات');
    await changeLanguage('zh');
    expect(document.documentElement.lang).toBe('zh');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('lng')).toBe('zh');
  });

  it('starts in the saved language, loading only its copy', async () => {
    localStorage.setItem('lng', 'ar');
    vi.resetModules();
    // Its time limit then never passes, so only the switch itself can end the wait.
    vi.useFakeTimers();
    const fresh = await import('../i18n');
    await fresh.i18nReady;
    expect(fresh.default.t('common.nav.home')).toBe('المنشورات');
    expect(fresh.default.t('nav.home', { ns: 'common' })).toBe('المنشورات');
    expect(fresh.default.resolvedLanguage).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(fresh.default.hasResourceBundle('zh', 'translation')).toBe(false);
  });

  it('starts wholly in English when the saved language fails to load', async () => {
    localStorage.setItem('lng', 'ar');
    vi.resetModules();
    vi.doMock('../locales/ar.json', () => { throw new Error('Chunk blocked'); });
    const fresh = await import('../i18n');
    expect(await fresh.startupSwitch).toBe(false);
    expect(fresh.default.t('common.nav.home')).toBe('Feed');
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    // Views format numbers and dates in `i18n.language`.
    expect((1234.5).toLocaleString(fresh.default.language)).toBe('1,234.5');
    await fresh.loadRouteCopy('shorts');
    expect(fresh.default.t('shorts:viewer.nextShort')).toBe('Next Short');
  });

  it('starts in English when the saved language stalls, then switches once it arrives', async () => {
    localStorage.setItem('lng', 'ar');
    vi.resetModules();
    let releaseCopy!: () => void;
    const heldCopy = new Promise<void>((resolve) => { releaseCopy = resolve; });
    vi.doMock('../locales/ar.json', async (importOriginal) => {
      await heldCopy;
      return importOriginal();
    });
    vi.useFakeTimers();
    const fresh = await import('../i18n');
    const ready = vi.fn();
    fresh.i18nReady.then(ready);

    await vi.advanceTimersByTimeAsync(2999);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toHaveBeenCalledOnce();
    expect(fresh.default.t('common.nav.home')).toBe('Feed');
    expect(fresh.isStarting()).toBe(true);

    releaseCopy();
    await fresh.startupSwitch;
    expect(fresh.default.t('common.nav.home')).toBe('المنشورات');
    expect(document.documentElement.dir).toBe('rtl');
    expect(fresh.isStarting()).toBe(false);
  });

  it('keeps the current language, but saves the choice, when the new one fails to load', async () => {
    vi.resetModules();
    vi.doMock('../locales/ar.json', () => { throw new Error('Chunk blocked'); });
    const fresh = await import('../i18n');
    expect(await fresh.changeLanguage('en')).toBe(true);
    expect(await fresh.changeLanguage('ar')).toBe(false);
    expect(fresh.default.language).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('lng')).toBe('ar');
  });

  it('ends in the language picked last, whichever loads first', async () => {
    vi.resetModules();
    const fresh = await import('../i18n');
    await fresh.changeLanguage('en');
    const slower = fresh.changeLanguage('ar');
    await fresh.changeLanguage('en');
    expect(await slower).toBe(true);
    expect(fresh.default.language).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('loads the Shorts copy with its route, then follows language changes', async () => {
    vi.resetModules();
    const fresh = await import('../i18n');
    await fresh.changeLanguage('en');
    expect(fresh.default.hasResourceBundle('en', 'shorts')).toBe(false);
    // Tips and uploads report from other pages too.
    expect(fresh.default.t('common:shorts.tipFailed')).toBe('The tip transaction failed');
    await fresh.loadRouteCopy('shorts');
    const deactivate = fresh.activateRouteCopy('shorts');
    expect(fresh.default.t('shorts:viewer.nextShort')).toBe('Next Short');
    expect(fresh.default.hasResourceBundle('ru', 'shorts')).toBe(false);
    const slower = fresh.changeLanguage('ru');
    await fresh.changeLanguage('en');
    await slower;
    expect(fresh.default.language).toBe('en');
    await fresh.changeLanguage('ru');
    expect(fresh.default.t('shorts:viewer.nextShort')).toBe('Следующее видео');
    deactivate();
  });

  it('opens Shorts in the new language when it is opened during a switch', async () => {
    vi.resetModules();
    let releaseCopy!: () => void;
    const heldCopy = new Promise<void>((resolve) => { releaseCopy = resolve; });
    vi.doMock('../locales/ar.json', async (importOriginal) => {
      await heldCopy;
      return importOriginal();
    });
    const fresh = await import('../i18n');
    await fresh.changeLanguage('en');
    const switching = fresh.changeLanguage('ar');
    await fresh.loadRouteCopy('shorts');
    expect(fresh.default.t('shorts:viewer.nextShort')).toBe('Next Short');
    releaseCopy();
    await switching;
    expect(fresh.default.t('shorts:viewer.nextShort')).toBe('الفيديو التالي');
  });

  it('loads English Shorts copy when the selected locale fails to load', async () => {
    vi.resetModules();
    vi.doMock('../features/shorts/locales/ru.json', () => { throw new Error('Chunk blocked'); });
    const fresh = await import('../i18n');
    await fresh.changeLanguage('ru');

    await fresh.loadRouteCopy('shorts');

    expect(fresh.default.t('shorts:viewer.nextShort')).toBe('Next Short');
    expect(fresh.default.language).toBe('ru');
  });

  it.each([false, true])('waits for held copy only when Shorts is active (%s)', async (active) => {
    vi.resetModules();
    let releaseCopy!: () => void;
    const heldCopy = new Promise<void>((resolve) => { releaseCopy = resolve; });
    vi.doMock('../features/shorts/locales/zh.json', async (importOriginal) => {
      await heldCopy;
      return importOriginal();
    });
    const fresh = await import('../i18n');
    await fresh.changeLanguage('zh');
    await fresh.changeLanguage('en');
    await fresh.loadRouteCopy('shorts');
    const deactivate = fresh.activateRouteCopy('shorts');
    if (!active) deactivate();

    const switching = fresh.changeLanguage('zh');
    try {
      expect(fresh.default.language).toBe(active ? 'en' : 'zh');
      const { result } = renderHook(() => useTranslation('shorts', { i18n: fresh.default }));
      expect(result.current.t('viewer.title')).toBe('Shorts');

      await act(async () => {
        releaseCopy();
        await switching;
        await vi.waitFor(() => expect(fresh.default.hasResourceBundle('zh', 'shorts')).toBe(true));
      });

      expect(fresh.default.language).toBe('zh');
      expect(result.current.t('viewer.title')).toBe('短视频');
    } finally {
      releaseCopy();
      deactivate();
    }
  });

  it('keeps Russian chrome with English fallback for untranslated deeper strings', async () => {
    await changeLanguage('ru');
    expect(i18n.t('nav.home', { ns: 'common' })).toBe('Лента');
    expect(i18n.t('portfolio.overview', { ns: 'common' })).toBe('Portfolio overview');
  });

  it('changes locale and direction even if persistence is blocked', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked'); });
    await changeLanguage('ar');
    expect(i18n.language).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });
});
