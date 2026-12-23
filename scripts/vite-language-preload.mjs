/**
 * Startup waits for the reader's language (src/i18n.ts), and only the entry bundle knows to ask
 * for it. This script in the page asks for it while that bundle is still downloading.
 */

/** The language a module holds the interface copy of. Ids use OS separators on Windows. */
export const languageOf = (id) => id.replace(/\\/g, '/').match(/\/src\/locales\/(\w+)\.json$/)?.[1];

/** Picks the language the way `detectInitialLanguage` in src/i18n.ts does. */
export const preloadScript = (files) => `(function () {
  var language = navigator.language;
  try { language = localStorage.getItem('lng') || language; } catch (e) {}
  var file = new Map(${JSON.stringify(files)}).get(String(language).toLowerCase().split(/[-_]/)[0]);
  if (!file) return;
  var link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = file;
  document.head.appendChild(link);
})();`;

/** [language, file] for each language that has a file of its own; English is in the entry. */
export function languageFiles(bundle) {
  return Object.values(bundle).flatMap((file) => (file.moduleIds || [])
    .map(languageOf)
    .filter((language) => language && language !== 'en')
    .map((language) => [language, `/${file.fileName}`]));
}

export function languagePreload() {
  return {
    name: 'language-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (_html, { bundle }) => [{
        tag: 'script',
        attrs: { nonce: '__CSP_NONCE__' },
        children: preloadScript(languageFiles(bundle)),
        // Below the stylesheet link it would wait for the stylesheet.
        injectTo: 'head-prepend',
      }],
    },
  };
}
