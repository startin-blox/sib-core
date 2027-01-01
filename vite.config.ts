import { resolve } from 'node:path';
import { NodeGlobalsPolyfillPlugin } from '@esbuild-plugins/node-globals-polyfill';
import { defineConfig } from 'vite';

export default defineConfig({
  root: './',
  base: './',
  resolve: {
    preserveSymlinks: true,
    alias: {
      stream: 'stream-browserify',
      buffer: 'buffer',
    },
  },
  define: {
    global: 'globalThis',
    'process.env': '{}',
  },
  optimizeDeps: {
    include: ['stream-browserify', 'buffer', 'loglevel'],
    esbuildOptions: {
      define: {
        global: 'globalThis',
        'process.env': '{}',
      },
    },
  },
  build: {
    sourcemap: false,
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'sib',
      formats: ['es'],
    },
    rollupOptions: {
      preserveEntrySignatures: 'strict',
      external: ['@huggingface/transformers'],
      input: [
        './src/index.ts',
        './src/store.ts',
        './src/libs/helpers.ts',
        './src/prompt-search.ts',
      ],
      output: {
        dir: 'dist',
        entryFileNames: '[name].js',
      },
      plugins: [
        NodeGlobalsPolyfillPlugin({
          buffer: true,
          process: true,
        }),
      ],
    },
    outDir: 'dist',
    minify: false,
    reportCompressedSize: false,
  },
});
