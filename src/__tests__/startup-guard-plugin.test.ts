/** Tests for scripts/vite-startup-guard.mjs, which explains what the guard is for. */
import { expect, it } from 'vitest';
import { findStartupLeaks } from '../../scripts/vite-startup-guard.mjs';

const chunk = (fileName: string, over: Record<string, unknown> = {}) => ({
  [fileName]: {
    type: 'chunk', fileName, isEntry: false, imports: [], moduleIds: [], ...over,
  },
});

it('finds a lazy-only module in the entry or behind its static imports, not behind dynamic ones', () => {
  const bundle = {
    ...chunk('main.js', {
      isEntry: true,
      imports: ['shared.js'],
      dynamicImports: ['chart.js'],
      moduleIds: ['/src/main.tsx', '/src/locales/ru.json'],
    }),
    // Chunks can import each other in a circle.
    ...chunk('shared.js', { imports: ['main.js'], moduleIds: ['/node_modules/recharts/index.js'] }),
    ...chunk('chart.js', { moduleIds: ['/node_modules/lightweight-charts/index.js'] }),
    'main.css': { type: 'asset', fileName: 'main.css' },
  };

  expect(findStartupLeaks(bundle, [/recharts|lightweight-charts/, /ru\.json$/]))
    .toEqual(['/src/locales/ru.json', '/node_modules/recharts/index.js']);
  expect(findStartupLeaks(bundle, [/lightweight-charts/])).toEqual([]);
});
