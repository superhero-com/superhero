import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

// Encode the final bytes once at build time. Process files serially to keep
// memory bounded on small Docker builders. Leave the originals for static hosts.
export function staticCompression() {
  return {
    name: 'static-compression',
    apply: 'build',
    writeBundle({ dir }, bundle) {
      for (const name of Object.keys(bundle)) {
        if (!/^assets\/[^/]+\.(?:js|css)$/.test(name)) continue;
        const file = join(dir, name);
        const bytes = readFileSync(file);
        if (bytes.length < 1024) continue;
        const br = brotliCompressSync(bytes, {
          params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
        });
        writeFileSync(file + '.br', br);
        writeFileSync(file + '.gz', gzipSync(bytes));
      }
    },
  };
}
