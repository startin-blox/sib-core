import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The store for Node, built after the browser build. An SSR build leaves the
// npm dependencies and the Node modules external, and adds no browser polyfill.
export default defineConfig({
  build: {
    ssr: resolve(__dirname, 'src/store.ts'),
    target: 'node24',
    outDir: 'dist/node',
    minify: false,
    // Without it, the entry also exports what its chunks import from it
    rollupOptions: { preserveEntrySignatures: 'strict' },
  },
});
