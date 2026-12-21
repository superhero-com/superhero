import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import zh from './locales/zh.json';
import ar from './locales/ar.json';
import ru from './locales/ru.json';

const LOCALES = {
  en, zh, ar, ru,
} as const;

export type LanguageCode = keyof typeof LOCALES;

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

// i18next resources: keep the original shape — the whole file as the default
// `translation` namespace, plus each top-level key spread as its own namespace.
const resources = Object.fromEntries(
  Object.entries(LOCALES).map(([code, data]) => [
    code,
    { translation: data, ...data },
  ]),
);

function isSupported(code: string): code is LanguageCode {
  return Object.prototype.hasOwnProperty.call(LOCALES, code);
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

const initialLanguage = detectInitialLanguage();

i18n.use(initReactI18next).init({
  resources,
  lng: initialLanguage,
  fallbackLng: 'en',
  supportedLngs: Object.keys(LOCALES),
  load: 'languageOnly',
  defaultNS: 'translation',
  ns: ['translation', ...Object.keys(en)],
  interpolation: { escapeValue: false },
  react: { bindI18nStore: 'added' },
});

applyDocumentLanguage(initialLanguage);
i18n.on('languageChanged', applyDocumentLanguage);

// Copy that only one lazy route shows, so the entry bundle doesn't carry it.
const ROUTE_COPY = {
  shorts: {
    en: () => import('./features/shorts/locales/en.json'),
    zh: () => import('./features/shorts/locales/zh.json'),
    ar: () => import('./features/shorts/locales/ar.json'),
    ru: () => import('./features/shorts/locales/ru.json'),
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
  const language = toSupportedLanguage(i18n.language);
  await Promise.all([
    loadCopy(namespace, 'en'),
    language === 'en' ? undefined : loadCopy(namespace, language).catch(() => undefined),
  ]);
}

export function activateRouteCopy(namespace: RouteNamespace) {
  activeRoutes.add(namespace);
  return () => { activeRoutes.delete(namespace); };
}

let requestedLanguage: LanguageCode;

/** Change the active language and persist the choice. */
export function changeLanguage(code: LanguageCode): Promise<unknown> {
  const language = toSupportedLanguage(code);
  requestedLanguage = language;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Persisting is best-effort; ignore storage failures.
  }
  const pending = [...openedRoutes].flatMap((namespace) => {
    if (i18n.hasResourceBundle(language, namespace)) return [];
    const copy = loadCopy(namespace, language);
    if (activeRoutes.has(namespace)) return [copy];
    copy.catch(() => undefined);
    return [];
  });
  if (!pending.length) return i18n.changeLanguage(language);
  return Promise.allSettled(pending)
    .then(() => (requestedLanguage === language ? i18n.changeLanguage(language) : undefined));
}

export default i18n;
