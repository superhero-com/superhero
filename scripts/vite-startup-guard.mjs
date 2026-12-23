/**
 * Fails the build when a module that only some pages need ends up in the code every page loads.
 * One re-export in a barrel file is enough for that, and nothing looks broken when it happens.
 */

/** The modules matching `lazyOnly` in the entry chunk or anything it statically imports. */
export function findStartupLeaks(bundle, lazyOnly) {
  const startup = new Set();
  const walk = (fileName) => {
    const chunk = bundle[fileName];
    if (chunk?.type !== 'chunk' || startup.has(chunk)) return;
    startup.add(chunk);
    chunk.imports.forEach(walk);
  };
  Object.values(bundle).filter((file) => file.isEntry).forEach((entry) => walk(entry.fileName));

  return [...startup].flatMap((chunk) => chunk.moduleIds)
    .filter((id) => lazyOnly.some((pattern) => pattern.test(id)));
}

export function startupGuard(lazyOnly) {
  return {
    name: 'startup-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      const leaks = findStartupLeaks(bundle, lazyOnly);
      if (!leaks.length) return;
      this.error([
        'These modules must load only on the pages that need them, but are in the startup bundle:',
        ...leaks.slice(0, 5).map((id) => `  ${id}`),
        ...(leaks.length > 5 ? [`  and ${leaks.length - 5} more`] : []),
        'Look for a static import of them, often through a barrel file (index.ts).',
      ].join('\n'));
    },
  };
}
