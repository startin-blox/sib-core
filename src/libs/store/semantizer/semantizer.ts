import type { Semantizer } from '@semantizer/types';
import { StoreService } from '../storeService.ts';
import { createSemantizer } from './create-semantizer.ts';
import LoaderQuadStreamCore from './index-loader-quad.ts';
import IndexLoader from './index-loader.ts';

declare global {
  var SEMANTIZER: Semantizer;
  var SEMANTIZER_INDEX_LOADER: IndexLoader;
  var SEMANTIZER_QUAD_STREAM_LOADER: LoaderQuadStreamCore;
}

// Loaders of globalThis.SEMANTIZER, for the applications which use it directly:
// they load with the default store. A search has its own loaders.
const getDefaultStore = () => StoreService.getInstance();
const indexLoader = new IndexLoader(getDefaultStore);
const loaderQuadStream = new LoaderQuadStreamCore(getDefaultStore);

const semantizer: Semantizer = createSemantizer(indexLoader, loaderQuadStream);

if (!globalThis.SEMANTIZER) {
  Object.defineProperty(globalThis, 'SEMANTIZER', {
    value: semantizer,
    writable: false, // can't be modified
    configurable: true, // can't be deleted
  });
}

// Export the index loader globally so DSP headers can be set for protected index access
if (!globalThis.SEMANTIZER_INDEX_LOADER) {
  Object.defineProperty(globalThis, 'SEMANTIZER_INDEX_LOADER', {
    value: indexLoader,
    writable: false,
    configurable: true,
  });
}

// Export the quad stream loader globally so DSP headers can be set for protected sub-index access
if (!globalThis.SEMANTIZER_QUAD_STREAM_LOADER) {
  Object.defineProperty(globalThis, 'SEMANTIZER_QUAD_STREAM_LOADER', {
    value: loaderQuadStream,
    writable: false,
    configurable: true,
  });
}
