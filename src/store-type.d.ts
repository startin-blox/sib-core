declare let sibStore: import('./libs/store/shared/types.ts').IStore;
import('./libs/store/cache/CacheManager.ts').CacheManagerInterface;

/**
 * `network-first` (default): a fresh cached resource is served as is, any other
 * one is fetched. `stale-while-revalidate`: a cached resource is served, then
 * fetched again, and the components are notified of a change.
 */
type ReadPolicy = 'network-first' | 'stale-while-revalidate';

interface StoreOptions {
  fetchMethod?: (
    input: RequestInfo,
    init?: RequestInit | undefined,
  ) => Promise<Response>;
  session?: Promise<any>;
  cacheManager?: CacheManagerInterface;
  readPolicy?: ReadPolicy;
}
