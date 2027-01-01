// Import minimal polyfills first
import './polyfills.ts';

// Import semantizer to make SEMANTIZER available globally
import './libs/store/semantizer/semantizer.ts';

import type {
  CacheEntryStatus,
  CacheSetOptions,
  CacheSubscription,
  CacheSubscriptionKind,
} from './libs/store/cache/CacheManager.ts';
import { IndexedDBCacheManager } from './libs/store/cache/IndexedDb.ts';
import type { IndexedDBCacheManagerOptions } from './libs/store/cache/IndexedDb.ts';
import { registerContext } from './libs/store/contexts/index.ts';
import { base_context as baseContext } from './libs/store/impl/ldp/LdpStore.ts';
import { platform } from './libs/store/platform/index.ts';

import { bindResource } from './libs/store/shared/bind-resource.ts';
import type { ResourceState } from './libs/store/shared/bind-resource.ts';
import type { StoreSubscriber } from './libs/store/shared/subscriptions.ts';

import {
  StoreType,
  hasQueryIndex,
  hasQueryIndexConjunction,
  hasSetLocalData,
} from './libs/store/shared/types.ts';
import type {
  ConjunctionQueryOptions,
  Container,
  GetDataArgs,
  IStore,
  LimitedResource,
  Resource,
  StoreConfig,
  StoreInstance,
} from './libs/store/shared/types.ts';
import { StoreService } from './libs/store/storeService.ts';

const sibStore = StoreService.getInstance();
if (!sibStore) throw new Error('Store is not available');

const semantizer = (globalThis as unknown as Record<string, unknown>)
  .SEMANTIZER;

// Expose store utilities globally via window.sib.store namespace
const { globals } = platform;
if (!globals.sib) {
  globals.sib = {} as typeof globals.sib;
}

globals.sib.store = {
  ldp: sibStore,
  service: StoreService,
  type: StoreType,
  hasQueryIndex,
  hasSetLocalData,
  hasQueryIndexConjunction,
  registerContext,
  bindResource,
};

// Keep backward compatibility
if (!globals.sibStore) {
  globals.sibStore = sibStore;
}

export {
  IndexedDBCacheManager,
  semantizer as SEMANTIZER,
  StoreService,
  StoreType,
  baseContext,
  bindResource,
  sibStore,
  // Type guards (runtime)
  hasQueryIndex,
  hasQueryIndexConjunction,
  hasSetLocalData,
};

// Types & interfaces (compile-time only, for TypeScript consumers)
export type {
  CacheEntryStatus,
  CacheSetOptions,
  CacheSubscription,
  CacheSubscriptionKind,
  ConjunctionQueryOptions,
  Container,
  GetDataArgs,
  IStore,
  IndexedDBCacheManagerOptions,
  LimitedResource,
  Resource,
  ResourceState,
  StoreConfig,
  StoreInstance,
  StoreSubscriber,
};
