import { defineConfig, loadEnv, type Plugin } from 'vite';
import path, { resolve } from 'path';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';

import { existsSync } from 'fs';
import { createRequire } from 'module';
import { chatPrecache } from './scripts/vite-chat-precache.mjs';
import { languagePreload } from './scripts/vite-language-preload.mjs';
import { routePreload } from './scripts/vite-route-preload.mjs';
import { staticCompression } from './scripts/vite-static-compression.mjs';
import { startupGuard } from './scripts/vite-startup-guard.mjs';

const require = createRequire(import.meta.url);

// Plugin to handle JSON imports from node_modules
const jsonPlugin = (): Plugin => ({
  name: 'json-resolver',
  enforce: 'pre', // Run before Vite's default JSON plugin
  resolveId(id: string, importer?: string) {
    // Only handle JSON imports from dex-contracts-v2
    if (id.endsWith('.json') && id.startsWith('dex-contracts-v2/')) {
      try {
        // Try to resolve using Node's module resolution
        const resolvedPath = require.resolve(id, {
          paths: [process.cwd(), importer ? path.dirname(importer) : process.cwd()],
        });
        // Return the resolved path - Vite's JSON plugin will handle loading it
        return resolvedPath;
      } catch {
        // If require.resolve fails, try manual resolution
        const parts = id.split(/[/\\]/);
        const packageName = parts[0];
        const filePath = parts.slice(1).join('/');
        const fullPath = resolve(process.cwd(), 'node_modules', packageName, filePath);
        if (existsSync(fullPath)) {
          return fullPath;
        }
      }
    }
    return null; // Let Vite handle other JSON files
  },
  // Don't override load - let Vite's JSON plugin handle it
});

// Only these prefixes are app-facing (kept in sync with `envPrefix` below). Never pass an
// empty prefix to `loadEnv` — `key.startsWith('')` is always true, so it would copy the
// ENTIRE build-machine `process.env` (secrets included) into the client bundle via `define`
// below (security-baseline §1.3: no secrets in client bundles).
const APP_ENV_PREFIXES = ['VITE_', 'VUE_APP_'];

const CHART_LIBRARIES = /node_modules[\\/](lightweight-charts|recharts|@visx|d3-)/;
const TRANSLATIONS = /[\\/]locales[\\/](?!en\.)\w+\.json$/;

export default defineConfig(({ mode }) => {
  // Load only app-facing envs (VITE_*/VUE_APP_*) from the app directory (where .env is located).
  const envDir = import.meta.dirname;
  const env = loadEnv(mode, envDir, APP_ENV_PREFIXES);
  // `loadEnv` never returns NODE_ENV (even with a matching prefix) — Vite treats it specially.
  // Re-add it explicitly: our own dev-only branches (e.g. src/hooks/usePortfolioValue.ts) and
  // several bundled dependencies branch on `process.env.NODE_ENV`. By the time this factory
  // runs, Vite has already set process.env.NODE_ENV (e.g. 'production' for `vite build`), so
  // this preserves prior behavior without re-exposing the rest of the host environment.
  env.NODE_ENV = process.env.NODE_ENV as string;
  return {
    plugins: [
      react(), svgr(), jsonPlugin(), chatPrecache(), languagePreload(),
      routePreload(), staticCompression(),
      startupGuard([
        CHART_LIBRARIES, TRANSLATIONS,
        /node_modules[\\/](moment|bctsl-sdk|dex-contracts-v2)[\\/]/,
        /[\\/]ProfileEditModal\.tsx$/,
      ]),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
      dedupe: ['react', 'react-dom'],
    },
    server: {
      warmup: {
        clientFiles: [
          './src/main.tsx', './src/App.tsx',
          './src/features/manifesto/Home.tsx', './src/features/social/views/FeedList.tsx',
        ],
      },
    },

    // Ensure env is loaded from the app directory
    // Vite will automatically expose VITE_* vars to import.meta.env
    envDir,
    define: {
      // Define process.env for compatibility - use object mapping to allow runtime access.
      // `env` is restricted to VITE_*/VUE_APP_* keys + NODE_ENV above — never the full
      // build-machine environment.
      'process.env': env,
    },
    build: {
      // Compression estimates retain extra output buffers; the serving layer
      // handles compression independently of this optional build report.
      reportCompressedSize: false,
      sourcemap: false,
      chunkSizeWarningLimit: 900,
      rolldownOptions: {
        input: {
          main: resolve(import.meta.dirname, 'index.html'),
        },
        output: {
          // Groups are tried in order, and each one also takes its modules' dependencies.
          // `initial` keeps startup code in one file instead of ~90 shared chunks. It comes
          // before the lazy groups so that React and other shared modules stay out of them;
          // otherwise every page would load the charts. `entriesAware` splits a lazy group by
          // the pages that use it, so articles don't load KaTeX for the whitepaper's formulas.
          codeSplitting: {
            groups: [
              { name: 'aeternity', test: /node_modules[\\/]@aeternity/ },
              { name: 'web3', test: /node_modules[\\/]@ethersproject/ },
              { name: 'initial', tags: ['$initial'] },
              // Share small icons across lazy pages without requesting each icon separately.
              { name: 'icons', minShareCount: 6, test: /node_modules[\\/]lucide-react[\\/]/ },
              {
                // Coalesce tiny utilities used by many pages, without pulling
                // their optional dependency trees into the initial bundle.
                name: 'helpers',
                minShareCount: 5,
                maxModuleSize: 3200,
                includeDependenciesRecursively: false,
                test: /[\\/]src[\\/](components[\\/](ui[\\/]|AeButton)|features[\\/]shared[\\/]|hooks[\\/]|utils[\\/])/,
              },
              {
                name: 'charts',
                entriesAware: true,
                test: CHART_LIBRARIES,
              },
              {
                name: 'markdown',
                entriesAware: true,
                test: /node_modules[\\/](katex|react-markdown|remark|rehype|micromark|mdast|hast)/,
              },
            ],
          },
        },
      },
    },
    css: {
      preprocessorOptions: {
        scss: {
          api: 'modern-compiler',
          loadPaths: [import.meta.dirname],
          additionalData: [
            '@use "src/styles/variables.scss" as *;',
            '@use "src/styles/mixins.scss" as *;',
          ].join(' '),
        },
      },
    },
    // Accept both prefixes in import.meta.env
    envPrefix: APP_ENV_PREFIXES,
    test: {
      globals: true,
      environment: 'jsdom',
      include: [
        'src/**/*.{test,spec}.{ts,tsx}',
        'server/**/*.{test,spec}.cjs',
        'netlify/**/*.{test,spec}.{ts,tsx}',
      ],
      setupFiles: './vitest.setup.ts',
      testTimeout: 30000,
      pool: 'forks',
      clearMocks: true,
      restoreMocks: true,
      unstubGlobals: true,
      unstubEnvs: true,
    },

  };
});
