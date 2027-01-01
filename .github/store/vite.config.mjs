import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const ROOT = resolve(import.meta.dirname, '../..');

// The Node build of the @startinblox/store package. Unlike `dist/node` in core, it holds its npm dependencies, as the
// browser build does: the @semantizer packages are not on npm.
export default defineConfig({
  root: ROOT,
  ssr: { noExternal: true },
  build: {
    ssr: resolve(ROOT, 'src/store.ts'),
    target: 'node22',
    outDir: 'dist-store-node',
    minify: false,
    rollupOptions: {
      preserveEntrySignatures: 'strict',
      output: {
        // Some dependencies call `require`, which does not exist in a module
        banner:
          "import { createRequire as createRequire$ } from 'node:module';\nconst require = createRequire$(import.meta.url);",
      },
    },
  },
});
