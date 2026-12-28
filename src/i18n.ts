import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';

export type LanguageCode = 'en' | 'zh' | 'ar' | 'ru';

type Copy = Record<string, unknown>;

// English is in the entry bundle because the other languages fall back to it for missing keys.
const LANGUAGE_COPY: Record<Exclude<LanguageCode, 'en'>, () => Promise<{ default: Copy }>> = {
  zh: () => import('./locales/zh.json'),
  ar: () => import('./locales/ar.json'),
  ru: () => import('./locales/ru.json'),
};

// The four language/script experiences the product supports, shown in the
// switcher in the client's stated order. Each label is written in its own
// script so the choice reads as a script choice, not only a locale code.
export const SUPPORTED_LANGUAGES: {
  code: LanguageCode;
  label: string;
  flag: string;
}[] = [
  { code: 'ru', label: 'Русский', flag: '🇷🇺' },
  { code: 'ar', label: 'العربية', flag: '🇸🇦' },
  { code: 'en', label: 'English', flag: '🇬🇧' },
  { code: 'zh', label: '中文', flag: '🇨🇳' },
];

// Languages that should render right-to-left.
export const RTL_LANGUAGES: LanguageCode[] = ['ar'];

const LANGUAGE_STORAGE_KEY = 'lng';

// i18next resources: the whole file as the default `translation` namespace, plus
// each top-level key spread as its own namespace.
const toNamespaces = (copy: Copy) => ({ translation: copy, ...copy }) as Record<string, Copy>;

function isSupported(code: string): code is LanguageCode {
  return SUPPORTED_LANGUAGES.some((language) => language.code === code);
}

/** Normalize browser/region tags and retire unsupported saved locales safely. */
export function toSupportedLanguage(language: unknown): LanguageCode {
  const base = typeof language === 'string' ? language.toLowerCase().split(/[-_]/)[0] : '';
  return isSupported(base) ? base : 'en';
}

function detectInitialLanguage(): LanguageCode {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved) return toSupportedLanguage(saved);
  } catch {
    // localStorage may be unavailable (SSR / privacy mode) — fall through.
  }
  try {
    return toSupportedLanguage(navigator.language);
  } catch {
    // navigator may be unavailable — fall through.
  }
  return 'en';
}

// Reflect language + direction on <html> so RTL languages (Arabic) lay out
// correctly and CSS `dir`-based rules apply.
function applyDocumentLanguage(code: string) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const language = toSupportedLanguage(code);
  root.lang = language;
  root.dir = RTL_LANGUAGES.includes(language) ? 'rtl' : 'ltr';
}

/** The language this visit asks for. The page stays in English if its copy fails to load. */
export const initialLanguage = detectInitialLanguage();

i18n.on('languageChanged', applyDocumentLanguage);
i18n.use(initReactI18next).init({
  resources: { en: toNamespaces(en) },
  // Number formats and route copy follow this too, so it is never a language without its copy.
  lng: 'en',
  fallbackLng: 'en',
  supportedLngs: SUPPORTED_LANGUAGES.map(({ code }) => code),
  load: 'languageOnly',
  defaultNS: 'translation',
  ns: ['translation', ...Object.keys(en)],
  interpolation: { escapeValue: false },
  react: { bindI18nStore: 'added' },
});

let requestedLanguage: LanguageCode = 'en';

const hasLanguageCopy = (language: LanguageCode) => i18n.hasResourceBundle(language, 'translation');

async function loadLanguageCopy(language: LanguageCode) {
  if (language === 'en' || hasLanguageCopy(language)) return;
  const { default: copy } = await LANGUAGE_COPY[language]();
  Object.entries(toNamespaces(copy)).forEach(([namespace, strings]) => {
    // Silent: setting the language announces the copy once, instead of once per namespace.
    i18n.addResourceBundle(language, namespace, strings, false, false, {
      silent: true, skipCopy: true,
    });
  });
}

// Copy that only one lazy route shows, so the entry bundle doesn't carry it.
const ROUTE_COPY = {
  shorts: {
    en: () => import('./features/shorts/locales/en.json'),
    zh: () => import('./features/shorts/locales/zh.json'),
    ar: () => import('./features/shorts/locales/ar.json'),
    ru: () => import('./features/shorts/locales/ru.json'),
  },
  calendar: {
    en: () => import('./features/calendar/locales/en.json'),
    zh: () => import('./features/calendar/locales/zh.json'),
    ar: () => import('./features/calendar/locales/ar.json'),
    ru: () => import('./features/calendar/locales/ru.json'),
  },
};
type RouteNamespace = keyof typeof ROUTE_COPY;
const openedRoutes = new Set<RouteNamespace>();
const activeRoutes = new Set<RouteNamespace>();

async function loadCopy(namespace: RouteNamespace, language: LanguageCode) {
  if (i18n.hasResourceBundle(language, namespace)) return;
  const { default: copy } = await ROUTE_COPY[namespace][language]();
  if (!i18n.hasResourceBundle(language, namespace)) {
    i18n.addResourceBundle(language, namespace, copy);
  }
}

export async function loadRouteCopy(namespace: RouteNamespace) {
  openedRoutes.add(namespace);
  // Both, because a switch under way can still go through or fail.
  const languages = new Set([toSupportedLanguage(i18n.language), requestedLanguage]);
  languages.delete('en');
  await Promise.all([
    loadCopy(namespace, 'en'),
    ...[...languages].map((language) => loadCopy(namespace, language).catch(() => undefined)),
  ]);
}

export function activateRouteCopy(namespace: RouteNamespace) {
  activeRoutes.add(namespace);
  return () => { activeRoutes.delete(namespace); };
}

/** Resolves to false if the copy failed to load, which leaves the language as it was. */
async function switchLanguage(language: LanguageCode): Promise<boolean> {
  requestedLanguage = language;
  const pending = [...openedRoutes].flatMap((namespace) => {
    if (i18n.hasResourceBundle(language, namespace)) return [];
    const copy = loadCopy(namespace, language).catch(() => undefined);
    return activeRoutes.has(namespace) ? [copy] : [];
  });
  if (!hasLanguageCopy(language)) pending.push(loadLanguageCopy(language).catch(() => undefined));
  if (pending.length) await Promise.all(pending);
  // Another language was picked in the meantime, and that switch reports for itself.
  if (requestedLanguage !== language) return true;
  if (!hasLanguageCopy(language)) return false;
  await i18n.changeLanguage(language);
  return true;
}

let startupEnded = false;

/** The switch to `initialLanguage`. Never rejects, and resolves like `changeLanguage`. */
export const startupSwitch = switchLanguage(initialLanguage)
  .finally(() => { startupEnded = true; });

/** Whether the page is still to switch to `initialLanguage`. Picking another language ends it. */
export const isStarting = () => !startupEnded && requestedLanguage === initialLanguage;

const FIRST_RENDER_WAIT_MS = 3000;

/**
 * Await before the first render, which would otherwise be in English. Never rejects, and stops
 * waiting for a stalled download: the page then switches language when the copy arrives.
 */
export const i18nReady = Promise.race([
  startupSwitch,
  new Promise((resolve) => { setTimeout(resolve, FIRST_RENDER_WAIT_MS); }),
]);

/** Saves the choice, which the next visit starts in even if the switch fails now. */
export function changeLanguage(code: LanguageCode): Promise<boolean> {
  const language = toSupportedLanguage(code);
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Persisting is best-effort; ignore storage failures.
  }
  return switchLanguage(language);
}

export default i18n;
