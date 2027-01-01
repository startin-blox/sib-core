import type * as JSONLDContextParser from 'jsonld-context-parser';
import { AuthFetchResolver } from '../../auth/AuthFetchResolver.ts';
import type { CacheManagerInterface } from '../../cache/CacheManager.ts';
import { InMemoryCacheManager } from '../../cache/InMemory.ts';
import {
  type CacheItemMetadata,
  LocalStorageCacheMetadataManager,
} from '../../cache/LocalStorageCacheMetadata.ts';
import { platform } from '../../platform/index.ts';
import type { ServerPaginationOptions } from '../../shared/options/server-pagination.ts';
import type { ServerSearchOptions } from '../../shared/options/server-search.ts';
import {
  type StoreSubscriber,
  Subscriptions,
} from '../../shared/subscriptions.ts';
import type { IStore, StoreConfig } from '../../shared/types.ts';
import type { Resource } from '../../shared/types.ts';
import { getFederatedCatalogueAPIWrapper } from './FederatedCatalogueAPIWrapper-instance.ts';
import type {
  FederatedCatalogueAPIWrapper,
  KeycloakLoginOptions,
} from './FederatedCatalogueAPIWrapper.ts';
import type { DcatService, Destination, Source } from './interfaces.ts';

/** An item fetched during a delta update, with the metadata to cache for it. */
interface FetchedItem {
  resource: any;
  metadata: CacheItemMetadata;
}

function parseAddress(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

function createSessionId(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === 'function') {
    return `session-${Date.now()}-${webCrypto.randomUUID()}`;
  }
  const bytes = webCrypto.getRandomValues(new Uint8Array(16));
  const random = Array.from(bytes, byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return `session-${Date.now()}-${random}`;
}

/**
 * `true` when `candidate` describes a version at least as recent as
 * `reference`. Equal versions keep the item listed last.
 */
function isAtLeastAsRecent(
  candidate: CacheItemMetadata,
  reference: CacheItemMetadata,
): boolean {
  const candidateUpload = candidate.uploadDatetime ?? '';
  const referenceUpload = reference.uploadDatetime ?? '';
  if (candidateUpload !== referenceUpload) {
    return candidateUpload > referenceUpload;
  }
  return (candidate.statusDatetime ?? '') >= (reference.statusDatetime ?? '');
}

/**
 * Several hashes can share the same @id, when the server lists an old and a
 * new version of an item together: keep the new version only.
 */
function keepLatestVersions(fetched: FetchedItem[]): FetchedItem[] {
  const latest = new Map<string, FetchedItem>();
  for (const item of fetched) {
    const current = latest.get(item.metadata.resourceId);
    if (!current || isAtLeastAsRecent(item.metadata, current.metadata)) {
      latest.set(item.metadata.resourceId, item);
    }
  }
  return [...latest.values()];
}

/**
 * Check if auth element has a valid authenticated session
 * Uses the auth element's isAuthenticated() method if available, otherwise checks localStorage
 */
async function checkAuthElementReady(authElement: Element): Promise<boolean> {
  try {
    // First, try using the auth element's isAuthenticated method
    if (typeof (authElement as any).isAuthenticated === 'function') {
      const isAuth = await (authElement as any).isAuthenticated();
      if (isAuth) {
        return true;
      }
    }

    // Also check if getAccessToken returns a value
    if (typeof (authElement as any).getAccessToken === 'function') {
      const token = await (authElement as any).getAccessToken();
      if (token) {
        return true;
      }
    }

    // Fallback: check localStorage for OIDC token
    const provider = authElement.querySelector(
      'sib-auth-provider-oidc',
    ) as HTMLElement | null;
    const authority = provider?.dataset?.authority;
    const clientId =
      provider?.dataset?.clientId || provider?.dataset?.clientName;

    if (authority && clientId) {
      const storageKey = `oidc.user:${authority}:${clientId}`;
      const stored = platform.storage.getItem(storageKey);
      if (stored) {
        const user = JSON.parse(stored);
        if (
          user.expires_at &&
          user.expires_at * 1000 > Date.now() &&
          user.access_token
        ) {
          return true;
        }
      }
    }
  } catch (error) {
    console.warn('[FederatedCatalogueStore] Error checking auth ready:', error);
  }
  return false;
}

/**
 * Wait for auth element to have an active authenticated session
 * This handles the race condition where sib-auth:activated fires before token exchange completes
 */
async function waitForAuthReady(maxWaitMs = 5000): Promise<boolean> {
  const startTime = Date.now();
  const checkInterval = 100;

  while (Date.now() - startTime < maxWaitMs) {
    const authElement = AuthFetchResolver.findAuthElement();
    if (authElement && (await checkAuthElementReady(authElement))) {
      console.log('[FederatedCatalogueStore] Auth is now ready');
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, checkInterval));
  }

  console.warn(
    `[FederatedCatalogueStore] Timed out waiting for auth after ${maxWaitMs}ms`,
  );
  return false;
}

export class FederatedCatalogueStore implements IStore<any> {
  cache: CacheManagerInterface;
  readonly subscriptions = new Subscriptions();
  /** Why the last fetch of the catalogue failed */
  private failure: unknown;
  private fcApi: FederatedCatalogueAPIWrapper | null = null;
  private metadataManager: LocalStorageCacheMetadataManager | null;
  private enableCaching: boolean;
  private cleanupAuth?: () => void;
  private isFetching = false; // Guard against concurrent/recursive getData calls
  private pendingGetData: Promise<any> | null = null;

  // Resolves once `fcApi` is wired (via configured login, OIDC auth, or the
  // 5s anonymous fallback). `getData()` awaits this, so callers no longer
  // need to implement their own auth-wait before invoking the store.
  private apiReady: Promise<void>;
  private resolveApiReady!: () => void;
  private apiReadyTimer?: ReturnType<typeof setTimeout>;

  constructor(private cfg: StoreConfig) {
    if (!this.cfg.endpoint) {
      throw new Error(
        'Missing required `endpoint` in StoreConfig for FederatedCatalogueStore',
      );
    }

    this.apiReady = new Promise<void>(resolve => {
      this.resolveApiReady = resolve;
    });

    // Hard ceiling: if neither a configured login nor sib-auth produces an
    // authenticated fetch within 5s, fall back to an unauthenticated fetch
    // so the store doesn't block forever on environments without OIDC.
    this.apiReadyTimer = setTimeout(() => {
      if (!this.fcApi && this.cfg.endpoint) {
        console.warn(
          '[FederatedCatalogueStore] Auth did not activate within 5s; ' +
            'falling back to unauthenticated fetch.',
        );
        this.fcApi = getFederatedCatalogueAPIWrapper(
          this.cfg.endpoint,
          {} as KeycloakLoginOptions,
          fetch.bind(globalThis),
        );
      }
      this.resolveApiReady();
    }, 5000);

    // Always listen for auth activation events
    this.cleanupAuth = AuthFetchResolver.onAuthActivated(
      this.resolveFetch.bind(this),
    );

    if (this.cfg.login) {
      // Use configured Keycloak credentials - can initialize immediately
      const fetchAuth = AuthFetchResolver.getAuthFetch();
      this.fcApi = getFederatedCatalogueAPIWrapper(
        this.cfg.endpoint,
        this.cfg.login as KeycloakLoginOptions,
        fetchAuth,
      );
      this.markApiReady();
    } else {
      // No login config - we rely on sib-auth OIDC
      // Initialize fcApi asynchronously once auth is confirmed ready
      this.initializeWithOidcAuth();
    }

    this.cache = new InMemoryCacheManager();

    // Initialize localStorage cache metadata if enabled
    this.enableCaching = this.cfg.enableLocalStorageMetadata === true;
    if (this.enableCaching && this.cfg.endpoint) {
      const cacheTTL = this.cfg.cacheTTL || 2 * 60 * 60 * 1000; // Default 2 hours
      this.metadataManager = new LocalStorageCacheMetadataManager(
        this.cfg.endpoint,
        cacheTTL,
      );

      // Check for page reload and clear cache if needed
      this.handlePageReload();
    } else {
      this.metadataManager = null;
    }
  }

  disconnectedCallback() {
    this.cleanupAuth?.();
    if (this.apiReadyTimer !== undefined) {
      clearTimeout(this.apiReadyTimer);
      this.apiReadyTimer = undefined;
    }
  }

  /**
   * Cancel the fallback timer and resolve the ready-promise. Safe to call
   * multiple times — Promise resolution is idempotent.
   */
  private markApiReady(): void {
    if (this.apiReadyTimer !== undefined) {
      clearTimeout(this.apiReadyTimer);
      this.apiReadyTimer = undefined;
    }
    this.resolveApiReady();
  }

  /**
   * Initialize the store with OIDC authentication
   * Only proceeds once auth is confirmed ready with a valid token
   * Falls back to unauthenticated fetch if no auth element is present (e.g., test environment)
   */
  private async initializeWithOidcAuth(): Promise<void> {
    if (!this.cfg.endpoint) {
      console.warn(
        '[FederatedCatalogueStore] No endpoint configured, skipping OIDC initialization',
      );
      return;
    }

    const authElement = AuthFetchResolver.findAuthElement();
    if (!authElement) {
      // No auth element found - initialize with basic fetch for test/anonymous mode
      // This allows the store to work in test environments or when no auth is required
      console.log(
        '[FederatedCatalogueStore] No auth element found, initializing with basic fetch (anonymous mode)',
      );
      this.fcApi = getFederatedCatalogueAPIWrapper(
        this.cfg.endpoint,
        {} as KeycloakLoginOptions,
        fetch.bind(globalThis),
      );
      this.markApiReady();
      return;
    }

    // Check if auth is already ready
    const isReady = await checkAuthElementReady(authElement);
    if (isReady) {
      const fetchAuth = (authElement as any).getFetch?.();
      if (typeof fetchAuth === 'function') {
        console.log(
          '[FederatedCatalogueStore] Auth is ready, initializing fcApi',
        );
        this.fcApi = getFederatedCatalogueAPIWrapper(
          this.cfg.endpoint,
          {} as KeycloakLoginOptions,
          fetchAuth,
        );
        this.markApiReady();
      }
    } else {
      console.log(
        '[FederatedCatalogueStore] Auth not ready yet, will wait for activation event',
      );
    }
  }

  /**
   * Resolve fetch and session from auth activation event
   * @param event - sib-auth:activated event
   */
  resolveFetch = async (event: any) => {
    if (!this.cfg.endpoint) {
      throw new Error(
        'Missing required `endpoint` in StoreConfig for FederatedCatalogueStore',
      );
    }
    if (event.detail.fetch) {
      // Wait for auth to be truly ready (token available) before initializing
      // This handles the race condition where the event fires before token exchange completes
      console.log(
        '[FederatedCatalogueStore] Auth activation event received, verifying token is ready...',
      );

      const isReady = await waitForAuthReady(5000);
      if (!isReady) {
        console.warn(
          '[FederatedCatalogueStore] Auth activation event received but token not ready, skipping initialization',
        );
        return;
      }

      // When using authenticated fetch from sib-auth, pass empty login options
      // This tells FederatedCatalogueAPIWrapper to use the fetch directly
      // instead of doing its own Keycloak token management
      const wasAlreadyReady = this.fcApi !== null;
      this.fcApi = getFederatedCatalogueAPIWrapper(
        this.cfg.endpoint,
        {} as KeycloakLoginOptions,
        event.detail.fetch,
      );
      this.markApiReady();

      // Only refetch on subsequent re-activations (e.g. token refresh). The
      // initial activation is already covered by getData() awaiting apiReady.
      if (wasAlreadyReady) {
        console.log(
          '[FederatedCatalogueStore] Auth re-activated, triggering data refetch',
        );
        this.triggerRefetch();
      }
    }
  };

  /**
   * Trigger a refetch of data by dispatching a save event for the container
   * This causes components bound to this store to refresh their data
   */
  private async triggerRefetch(): Promise<void> {
    // Small delay to ensure fcApi is fully ready
    await new Promise(resolve => setTimeout(resolve, 100));

    // Use the endpoint URL for the save event - this contains "fc" keyword
    // and doesn't start with "store://" which would be filtered out
    const resourceId = this.cfg.endpoint || this.buildContainerId();

    // Dispatch save event to trigger component refresh
    // The fc-catalog component listens for 'save' events with keywords like "fc"
    platform.events.dispatchEvent(
      new CustomEvent('save', {
        detail: { resource: { '@id': resourceId } },
        bubbles: true,
      }),
    );

    // Also dispatch a specific event for stores that need explicit refresh
    platform.events.dispatchEvent(
      new CustomEvent('fc-store-auth-ready', {
        detail: { storeEndpoint: this.cfg.endpoint, containerId: resourceId },
        bubbles: true,
      }),
    );
  }

  /**
   * Handle page reload detection and clear cache if it's a new session
   */
  private handlePageReload(): void {
    try {
      const SESSION_KEY = 'fc-session-id';

      // Generate or retrieve session ID
      let sessionId = platform.sessionStorage.getItem(SESSION_KEY);
      if (!sessionId) {
        // New session - generate unique ID and clear cache
        sessionId = createSessionId();
        platform.sessionStorage.setItem(SESSION_KEY, sessionId);

        // Clear localStorage cache on fresh page load (new session)
        this.metadataManager?.clear();
      }

      const stats = this.metadataManager?.getCacheStats();
      if (stats) {
      }
    } catch (error) {
      console.warn(
        '[FederatedCatalogueStore] Error handling page reload:',
        error,
      );
    }
  }

  private resolveTargetType(args: any): string {
    if (typeof args === 'string') return args;
    if (typeof args === 'object' && args !== null) {
      return args.targetType ?? args.id ?? '';
    }
    return '';
  }

  /**
   * Build deterministic local container id based on endpoint and container type.
   */
  private buildContainerId(containerType = 'default'): string {
    const endpointHash =
      this.cfg.endpoint?.replace(/[^a-zA-Z0-9]/g, '') || 'unknown';
    return `store://local.fc-${endpointHash}-${containerType}/`;
  }

  /**
   * Build the container view returned to callers. The cache always holds the
   * full set (needed for delta updates), but each catalogue tab requests a
   * single rdf-type via getData({ targetType }) — wired by OrbitFCComponent
   * from the route's `rdf-type`. Honour that here, and also drop entries with
   * no displayable name so incomplete self-descriptions never render as blank
   * cards. The cached resource is left untouched (a filtered copy is returned).
   */
  private buildOutputContainer(
    resource: Resource,
    targetType: string,
  ): Resource {
    const items = resource?.['ldp:contains'];
    if (!Array.isArray(items)) return resource;
    const filtered = items.filter((item: any) => {
      const name = item?.name;
      if (!name || String(name).trim().length === 0) return false;
      if (!targetType) return true;
      const t = item?.['@type'];
      const last = Array.isArray(t) ? t[t.length - 1] : t;
      return last === targetType;
    });
    if (filtered.length === items.length) return resource;
    return { ...resource, 'ldp:contains': filtered };
  }

  async getData(args: any) {
    // Guard against recursive/concurrent calls (e.g., from save event triggering cache invalidation)
    if (this.isFetching) {
      if (this.pendingGetData) {
        return this.pendingGetData;
      }
      // Already fetching but no pending promise - just return empty to break the loop
      return null;
    }

    // Set guard immediately before any processing
    this.isFetching = true;

    const executeGetData = async (): Promise<any> => {
      // Block until fcApi is wired (configured login, OIDC auth event, or
      // the 5s anonymous fallback). Avoids the old pattern where callers
      // had to wait for `sib-auth:activated` themselves before invoking.
      await this.apiReady;

      const targetType = this.resolveTargetType(args);

      if (!this.fcApi) {
        // Defensive fallback: apiReady resolved but fcApi is still null.
        // Should not happen — the 5s timer always sets an anonymous fetch.
        console.warn(
          '[FederatedCatalogueStore] apiReady resolved without fcApi, returning empty container',
        );
        return await this.initLocalDataSourceContainer();
      }

      // Check if we have cached data and metadata is valid
      const cacheIsValid =
        this.enableCaching && this.metadataManager?.isCacheValid();
      const hasCached = this.hasCachedData();

      if (cacheIsValid && hasCached) {
        return await this.getDeltaUpdatedData(targetType);
      }
      // Clear invalid cache if metadata exists but no resource data
      if (cacheIsValid && !hasCached && this.metadataManager) {
        this.metadataManager.clear();
      }

      return await this.getFullData(targetType);
    };

    const fetching = executeGetData().catch(error => {
      this.failure = error;
      throw error;
    });
    this.pendingGetData = fetching.finally(() => {
      this.isFetching = false;
      this.pendingGetData = null;
    });

    return this.pendingGetData;
  }

  /**
   * Check if we have actual cached data in localStorage
   */
  private hasCachedData(): boolean {
    try {
      if (!this.metadataManager) {
        return false;
      }

      const resource = this.metadataManager.getResource();
      const hasResourceData = !!(
        resource?.['ldp:contains'] && resource['ldp:contains'].length > 0
      );
      const metadataItemCount =
        this.metadataManager.getCacheStats().itemCount || 0;

      return hasResourceData && metadataItemCount > 0;
    } catch (error) {
      console.error(
        '[FederatedCatalogueStore] Error checking cached data:',
        error,
      );
      return false;
    }
  }

  /**
   * Perform delta update - only fetch changed items
   */
  private async getDeltaUpdatedData(targetType: string): Promise<Resource> {
    if (!this.fcApi || !this.metadataManager) {
      return await this.getFullData(targetType);
    }

    try {
      const apiList = await this.fcApi.getAllSelfDescriptions();

      if (!apiList || !apiList.items) {
        console.warn('[FederatedCatalogueStore] No items returned from API');
        return await this.getFullData(targetType);
      }

      // Get existing cached resource from localStorage
      const resource = this.metadataManager.getResource();
      if (!resource) {
        return await this.getFullData(targetType);
      }

      // Ensure resource has proper structure
      if (!resource['@id']) {
        resource['@id'] = this.buildContainerId();
      }
      if (!Array.isArray(resource['ldp:contains'])) {
        resource['ldp:contains'] = [];
      }

      // Get known hashes from metadata
      const knownHashes = this.metadataManager.getKnownHashes();

      // Safety check for apiList.items
      const items = apiList?.items || [];
      if (!Array.isArray(items)) {
        console.warn('[FederatedCatalogueStore] apiList.items is not an array');
        return this.buildOutputContainer(resource, targetType); // partial container
      }

      const apiHashes = new Set(items.map(item => item.meta.sdHash));

      // Compute delta
      const newHashes: string[] = [];
      const updatedHashes: string[] = [];
      const deletedHashes: string[] = [];

      // Find new and updated items
      for (const item of items) {
        const hash = item.meta.sdHash;
        if (!knownHashes.has(hash)) {
          // New item
          newHashes.push(hash);
        } else {
          // Check if updated
          const cachedMeta = this.metadataManager.getItemMetadata(hash);
          if (cachedMeta) {
            if (
              item.meta.uploadDatetime > cachedMeta.uploadDatetime ||
              item.meta.statusDatetime > cachedMeta.statusDatetime
            ) {
              updatedHashes.push(hash);
            }
          }
        }
      }

      // Find deleted items
      for (const hash of knownHashes) {
        if (!apiHashes.has(hash)) {
          deletedHashes.push(hash);
        }
      }

      // Fetch new and updated items
      const toFetch = [...newHashes, ...updatedHashes];
      const fetched: FetchedItem[] = [];

      for (const hash of toFetch) {
        try {
          const sd: Source | null =
            await this.fcApi.getSelfDescriptionByHash(hash);
          const apiItem = items.find(i => i.meta.sdHash === hash);
          if (!sd || !apiItem) {
            throw new Error(`No self description returned for hash ${hash}`);
          }

          const mappedResource = this.mapSourceToDestination(sd, {
            temsServiceBase: this.cfg.temsServiceBase as string,
            temsCategoryBase: this.cfg.temsCategoryBase as string,
            temsImageBase: this.cfg.temsImageBase as string,
            temsProviderBase: this.cfg.temsProviderBase as string,
          });

          fetched.push({
            resource: mappedResource,
            metadata: {
              sdHash: hash,
              uploadDatetime: apiItem.meta.uploadDatetime,
              statusDatetime: apiItem.meta.statusDatetime,
              cachedAt: Date.now(),
              resourceId: mappedResource['@id'],
            },
          });
        } catch (error) {
          console.error(
            `[FederatedCatalogueStore] Error fetching hash ${hash}:`,
            error,
          );
        }
      }

      // A new or changed item that cannot be read may be the new version of an
      // item that looks deleted: no deletion is applied in this update, the
      // next one tries again. The items that were read are still added.
      if (fetched.length < toFetch.length) {
        console.warn(
          '[FederatedCatalogueStore] Delta update incomplete, no item is removed',
        );
        if (fetched.length === 0) {
          return this.buildOutputContainer(resource, targetType);
        }
        deletedHashes.length = 0;
      }

      // @id of the items the server still lists, and of the cached versions
      // replaced by a freshly fetched one.
      const listedIds = new Set<string>();
      const replacedIds = new Set<string>();
      const fetchedHashes = new Set(fetched.map(item => item.metadata.sdHash));

      for (const hash of apiHashes) {
        if (fetchedHashes.has(hash)) continue;
        const cachedMeta = this.metadataManager.getItemMetadata(hash);
        if (cachedMeta?.resourceId) listedIds.add(cachedMeta.resourceId);
      }

      for (const item of fetched) {
        listedIds.add(item.metadata.resourceId);
        replacedIds.add(item.metadata.resourceId);
        const previousMeta = this.metadataManager.getItemMetadata(
          item.metadata.sdHash,
        );
        if (previousMeta?.resourceId) replacedIds.add(previousMeta.resourceId);
      }

      // An item is removed only when no hash that is still listed has its @id:
      // the server may list an old and a new version of the same item together.
      const idsToRemove = new Set<string>();
      for (const hash of deletedHashes) {
        const cachedMeta = this.metadataManager.getItemMetadata(hash);
        const id = cachedMeta?.resourceId;
        if (id && !listedIds.has(id)) idsToRemove.add(id);
      }

      const updatedResource: Resource = {
        ...resource,
        'ldp:contains': [
          ...resource['ldp:contains'].filter(
            (item: any) =>
              !idsToRemove.has(item?.['@id']) &&
              !replacedIds.has(item?.['@id']),
          ),
          ...keepLatestVersions(fetched).map(item => item.resource),
        ],
      };

      // Drop the deleted items from the metadata, then save the container
      // without them. A full localStorage must not lose the data: the store
      // still returns it, only the cache is left out of date.
      try {
        if (deletedHashes.length > 0) {
          this.metadataManager.removeItems(deletedHashes);
        }
        this.metadataManager.updateCache(
          updatedResource,
          fetched.map(item => item.metadata),
        );
      } catch (error) {
        console.error(
          '[FederatedCatalogueStore] Error saving the localStorage cache:',
          error,
        );
      }

      this.failure = undefined;
      await this.cacheResource(updatedResource['@id'], updatedResource);

      platform.events.dispatchEvent(
        new CustomEvent('save', {
          detail: { resource: { '@id': updatedResource?.['@id'] } },
          bubbles: true,
        }),
      );

      return this.buildOutputContainer(updatedResource, targetType);
    } catch (error) {
      console.error(
        '[FederatedCatalogueStore] Delta update failed, falling back to full fetch:',
        error,
      );
      return await this.getFullData(targetType);
    }
  }

  /**
   * Perform full fetch - get all items (original behavior)
   */
  private async getFullData(targetType: string): Promise<Resource> {
    if (!this.fcApi) {
      console.warn(
        '[FederatedCatalogueStore] API not initialized yet, waiting for auth',
      );
      return await this.initLocalDataSourceContainer();
    }

    const resource = await this.initLocalDataSourceContainer();
    const dataset = await this.fcApi.getAllSelfDescriptions();

    const newMetadata: CacheItemMetadata[] = [];

    if (dataset?.items && Array.isArray(dataset.items)) {
      for (const item of dataset.items) {
        const sd: Source | null = await this.fcApi.getSelfDescriptionByHash(
          item.meta.sdHash,
        );
        if (sd) {
          try {
            const mappedResource = this.mapSourceToDestination(sd, {
              temsServiceBase: this.cfg.temsServiceBase as string,
              temsCategoryBase: this.cfg.temsCategoryBase as string,
              temsImageBase: this.cfg.temsImageBase as string,
              temsProviderBase: this.cfg.temsProviderBase as string,
            });
            resource['ldp:contains'].push(mappedResource);

            // Track metadata if caching is enabled
            if (this.enableCaching) {
              newMetadata.push({
                sdHash: item.meta.sdHash,
                uploadDatetime: item.meta.uploadDatetime,
                statusDatetime: item.meta.statusDatetime,
                cachedAt: Date.now(),
                resourceId: mappedResource['@id'],
              });
            }
          } catch (error) {
            console.error(
              '[FederatedCatalogueStore] Error mapping resource:',
              error,
            );
          }
        }
      }
    }

    // Update localStorage cache if caching is enabled
    if (this.enableCaching && this.metadataManager && newMetadata.length > 0) {
      this.metadataManager.updateCache(resource, newMetadata);
    }

    // The API does not check the status: an error has no list of items
    if (Array.isArray(dataset?.items)) {
      this.failure = undefined;
      this.subscriptions.notify([resource['@id']]);
    } else {
      this.failure = new Error('Catalogue request failed');
    }

    platform.events.dispatchEvent(
      new CustomEvent('save', {
        detail: { resource: { '@id': resource?.['@id'] } },
        bubbles: true,
      }),
    );

    return this.buildOutputContainer(resource, targetType);
  }

  /**
   * Initializes a local data source container with a deterministic ID.
   * This function creates a new local data source container with a predictable identifier
   * based on the endpoint configuration and sets it in the local store.
   * @param containerType Optional container type for different data categories
   * @returns A local data source container with a deterministic ID.
   */
  async initLocalDataSourceContainer(dataSrc = '', containerType = 'default') {
    if (!dataSrc) {
      dataSrc = this.buildContainerId(containerType);
    }
    const localContainer: Resource = {
      '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      '@type': 'ldp:Container',
      '@id': dataSrc,
      'ldp:contains': new Array<any>(),
      permissions: ['view'],
    };
    // Not a change to report: the container is not filled yet
    await this.storeLocalData(localContainer, dataSrc);
    return localContainer;
  }

  async get(
    id: string,
    _serverPagination?: ServerPaginationOptions,
    _serverSearch?: ServerSearchOptions,
  ): Promise<Resource | null> {
    try {
      const resource = await this.cache.get(id);
      return resource || null;
    } catch (error) {
      console.error(
        `[FederatedCatalogueStore] Error getting resource ${id}:`,
        error,
      );
      return null;
    }
  }
  subscribe(id: string, callback: StoreSubscriber): () => void {
    return this.subscriptions.subscribe(id, callback);
  }

  /** Resource from the cache, or after a fetch of the catalogue */
  async loadResource(id: string): Promise<Resource | null> {
    // A fetch in progress has only partly filled the cache
    await this.pendingGetData?.catch(() => undefined);
    if (!this.failure) {
      const cached = await this.get(id);
      if (cached) return cached;
    }
    await this.getData({});
    if (this.failure) throw this.failure;
    return this.get(id);
  }

  post(_resource: object, _id: string, _skipFetch?: boolean) {
    return Promise.resolve(null);
  }

  put(_resource: object, _id: string, _skipFetch?: boolean) {
    return Promise.resolve(null);
  }

  patch(_resource: object, _id: string, _skipFetch?: boolean) {
    return Promise.resolve(null);
  }

  delete(
    _id: string,
    _context?: JSONLDContextParser.JsonLdContextNormalized | null,
  ) {
    return Promise.resolve(null);
  }

  async clearCache(id: string) {
    try {
      if (await this.cache.has(id)) {
        await this.cache.delete(id);
      }
    } catch (error) {
      console.error(
        `[FederatedCatalogueStore] Error clearing cache for ${id}:`,
        error,
      );
    }
  }

  async cacheResource(key: string, resourceProxy: any) {
    try {
      await this.cache.set(key, resourceProxy);
      this.subscriptions.notify([key]);
    } catch (error) {
      console.error(
        `[FederatedCatalogueStore] Error caching resource ${key}:`,
        error,
      );
    }
  }
  _getLanguage() {
    return '';
  }
  selectLanguage(_selectedLanguageCode: string) {}

  getExpandedPredicate(
    _property: string,
    _context: JSONLDContextParser.JsonLdContextNormalized | null,
  ) {
    return null;
  }
  subscribeResourceTo(_resourceId: string, _nestedResourceId: string) {}

  async fetchAuthn(_iri: string, _options: any) {
    // if (!this.fetch) {
    //   console.warn('No fetch method available');
    // }

    // // Check if the session is available
    // // If not, wait for it to be available
    // let authenticated = false;
    // if (this.session) authenticated = await this.session;

    // if (this.fetch && authenticated) {
    //   // authenticated
    //   return this.fetch(iri, options);
    // }

    // // anonymous
    // if (options.headers) {
    //   options.headers = new Headers(options.headers);
    // }
    // return fetch(iri, options).then(response => response);
    return await Promise.resolve({} as Response);
  }

  async setLocalData(resource: object, id: string): Promise<string | null> {
    const stored = await this.storeLocalData(resource, id);
    if (stored) this.subscriptions.notify([id]);
    return stored;
  }

  private async storeLocalData(
    resource: object,
    id: string,
  ): Promise<string | null> {
    try {
      const resourceWithId = {
        ...resource,
        '@id': id,
      };
      await this.cache.set(id, resourceWithId);
      this.notifyComponents(id, resourceWithId);
      return id;
    } catch (error) {
      console.error(
        `[FederatedCatalogueStore] Error storing local data for ${id}:`,
        error,
      );
      return null;
    }
  }

  notifyComponents(id: string, resource: Resource) {
    platform.events.dispatchEvent(
      new CustomEvent('resoureReady', {
        detail: {
          id,
          resource,
          fetchedResource: resource,
        },
        bubbles: true,
      }),
    );
  }

  /**
   * Helper function to strip URN prefixes from strings
   */
  private stripUrnPrefix(id: string, prefix: string): string {
    if (id?.startsWith(prefix)) {
      return id.substring(prefix.length);
    }
    return id;
  }

  /**
   * Helper function to recursively strip urn:tems: prefix from all @id properties in an object
   */
  private stripTemsUrnFromPolicy(obj: any): any {
    if (obj === null || obj === undefined) {
      return obj;
    }

    if (typeof obj === 'string') {
      return this.stripUrnPrefix(obj, 'urn:tems:');
    }

    if (Array.isArray(obj)) {
      return obj.map(item => this.stripTemsUrnFromPolicy(item));
    }

    if (typeof obj === 'object') {
      const result: any = {};
      for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
          if (key === '@id') {
            // Strip urn:tems: prefix from @id properties
            result[key] = this.stripUrnPrefix(obj[key], 'urn:tems:');
          } else {
            // Recursively process nested objects
            result[key] = this.stripTemsUrnFromPolicy(obj[key]);
          }
        }
      }
      return result;
    }

    return obj;
  }

  /**
   * 2. Revised mapping function:
   *    - If "dcat:service" exists at credentialSubject level, map from that directly.
   *    - If "dcat:dataset" exists, check if it contains a nested "dcat:service":
   *      - If yes, extract information from the nested dcat:service and treat as tems:Service
   *      - If no, treat the dataset itself as the source (tems:DataOffer)
   *    - Use gax-core:operatedBy when dcat:service is present, and gax-core:offeredBy when dcat:dataset is used.
   *    - Extract contract negotiation fields for Dataspace Protocol support.
   */
  private mapSourceToDestination(
    src: Source,
    opts: {
      temsServiceBase: string; // e.g. "https://api.tems-stg.startinblox.com/services/"
      temsCategoryBase: string; // e.g. "https://api.tems-stg.startinblox.com/providers/categories/"
      temsImageBase: string; // e.g. "https://api.tems-stg.startinblox.com/objects/images/"
      temsProviderBase: string; // e.g. "https://api.tems-stg.startinblox.com/providers/"
    },
  ): Destination {
    const vc = src.verifiableCredential;
    const cs = vc.credentialSubject;

    // FC may return JSON-LD properties in either compact ("foaf:thumbnail",
    // "dcterms:creator") or fully-expanded ("http://xmlns.com/foaf/0.1/thumbnail")
    // form depending on the outbound context. These helpers read either form.
    const FOAF_THUMBNAIL_KEYS = [
      'foaf:thumbnail',
      'http://xmlns.com/foaf/0.1/thumbnail',
    ];
    const FOAF_NAME_KEYS = ['foaf:name', 'http://xmlns.com/foaf/0.1/name'];
    const DCTERMS_CREATOR_KEYS = [
      'dcterms:creator',
      'dct:creator',
      'http://purl.org/dc/terms/creator',
    ];
    const RDF_RESOURCE_KEYS = [
      'rdf:resource',
      'http://www.w3.org/1999/02/22-rdf-syntax-ns#resource',
    ];
    const pickKey = (obj: any, keys: string[]): any => {
      if (!obj) return undefined;
      for (const k of keys) if (obj[k] !== undefined) return obj[k];
      return undefined;
    };
    const getThumbnailUrl = (obj: any): string =>
      pickKey(pickKey(obj, FOAF_THUMBNAIL_KEYS), RDF_RESOURCE_KEYS) || '';
    const getCreator = (obj: any): any => pickKey(obj, DCTERMS_CREATOR_KEYS);

    // 1) Determine which child of the credentialSubject holds the offering
    //    block. TEMS distinguishes the two catalogue tabs by the child found
    //    under credentialSubject['dcat:dataset'][0]:
    //      - a nested 'dcat:dataset' (catalog asset) → tems:DataOffer
    //      - a nested 'dcat:service'                 → tems:Service
    //    A top-level cs['dcat:service'] is also honoured as a service.
    //    NB: catalog entries carry BOTH a rich nested 'dcat:dataset' and a stub
    //    'dcat:service' (a bare connector endpoint). The nested dataset wins
    //    because that is where the descriptive metadata actually lives.
    let catInfo: DcatService;
    let usedKey: 'service' | 'dataset' | 'nested-service' | 'nested-dataset';
    let type: 'tems:Service' | 'tems:DataOffer';
    // credentialSubject['dcat:dataset'][0], kept around so the endpoint /
    // distribution / policy siblings can still be read regardless of which
    // child supplied the descriptive metadata.
    const datasetBlock: any =
      cs['dcat:dataset'] && cs['dcat:dataset'].length > 0
        ? cs['dcat:dataset'][0]
        : undefined;

    // tems-sd-signer wraps every offering under a nested 'dcat:service', so
    // producers flag a data-offering via @type=dcat:Dataset or tc:offeringKind.
    const detectIsDataOffer = (block: any): boolean => {
      if (!block || typeof block !== 'object') return false;
      const rawType = block['@type'];
      const types = Array.isArray(rawType) ? rawType : rawType ? [rawType] : [];
      const datasetTypeHit = types.some(
        (t: any) =>
          typeof t === 'string' &&
          (t === 'dcat:Dataset' ||
            t === 'http://www.w3.org/ns/dcat#Dataset' ||
            t === 'tems:DataOffer' ||
            t === 'temscore:DataOffer' ||
            t === 'http://tems.org/2024/temscore#DataOffer'),
      );
      if (datasetTypeHit) return true;
      const kind =
        block['tc:offeringKind'] ||
        block['temscore:offeringKind'] ||
        block['http://tems.org/2024/temscore#offeringKind'];
      return typeof kind === 'string' && /dataoffer/i.test(kind);
    };

    if (cs['dcat:service']) {
      // Case 1: Direct dcat:service at credentialSubject level
      catInfo = cs['dcat:service'];
      usedKey = 'service';
      type = detectIsDataOffer(catInfo) ? 'tems:DataOffer' : 'tems:Service';
    } else if (datasetBlock) {
      const nestedDataset = datasetBlock['dcat:dataset'];
      // The FC ships catalogs with an EMPTY 'dcat:dataset': [] (truthy but with
      // no [0]). Resolve the first entry up front so an empty array falls
      // through to the nested 'dcat:service' instead of yielding undefined.
      const firstNestedDataset = Array.isArray(nestedDataset)
        ? nestedDataset[0]
        : nestedDataset;

      if (firstNestedDataset) {
        // Case 2: dcat:dataset[0] is a dcat:Catalog wrapping a dataset. The
        // descriptive metadata lives in the nested dataset; the sibling
        // dcat:service is only a bare connector-endpoint stub.
        catInfo = firstNestedDataset;
        usedKey = 'nested-dataset';
        type = 'tems:DataOffer';
      } else if (datasetBlock['dcat:service']) {
        // Case 3: nested dcat:service — the default tems-sd-signer shape.
        catInfo = datasetBlock['dcat:service'];
        usedKey = 'nested-service';
        type = detectIsDataOffer(catInfo) ? 'tems:DataOffer' : 'tems:Service';
      } else {
        // Case 4: treat the dataset block itself as the source.
        catInfo = datasetBlock;
        usedKey = 'dataset';
        type = 'tems:DataOffer';
      }
    } else {
      throw new Error(
        "Expected either credentialSubject['dcat:service'] or a non-empty array in ['dcat:dataset']",
      );
    }

    if (!catInfo) {
      throw new Error(
        `Could not locate an offering block (used key: ${usedKey}); resolved catInfo is empty`,
      );
    }

    // 2) Build TEMS-style @id from the Resource's @id.
    //    sib-router treats @id as opaque, so a bare URN keeps the address bar
    //    short and avoids the double-encoded synthetic host previously baked
    //    in via opts.temsServiceBase. Container children below (categories,
    //    images) hang off the URN with a `/…` separator, which is legal in
    //    the URN NSS (RFC 8141).
    const resourceId = cs['@id'];
    const rawSlug = resourceId.split('/').pop() || 'unknown';
    const bareUuid = rawSlug.replace(/^urn:uuid:/i, '');
    const serviceId = `urn:uuid:${bareUuid}`;

    // 3) Map issuanceDate → creation_date; expirationDate → update_date
    const creation_date = vc.issuanceDate;
    const update_date = vc.expirationDate;

    // 4) Map dcterms:title + rdfs:comment → name + description
    const name = catInfo['dcterms:title'] || catInfo['dct:title'];
    const description = catInfo['rdfs:comment'];

    // 5) long_description ← join dcat:keyword into a single string.
    //    The FC collapses single-element arrays to scalars, so normalise first
    //    (a bare string would otherwise crash keywords.join / keywords.map and
    //    drop the whole offering).
    const rawKeywords: any = catInfo['dcat:keyword'];
    const keywords: string[] = Array.isArray(rawKeywords)
      ? rawKeywords
      : rawKeywords != null
        ? [rawKeywords]
        : [];
    const long_description =
      keywords.length > 0 ? `Keywords: ${keywords.join(', ')}` : '';

    // 6) Build categories container from keywords
    const categories = {
      '@id': `${serviceId}/categories`,
      '@type': 'ldp:Container' as const,
      'ldp:contains': keywords.map(kw => ({
        '@id': `${opts.temsCategoryBase}${encodeURIComponent(kw)}/`,
        '@type': 'tems:Category' as const,
        name: kw,
      })),
    };

    // 7) Determine activation_status / is_in_app / is_external / is_api.
    //    NB: do NOT fall back to the catalog's stub dcat:service endpoint — it
    //    is a placeholder ("http://tems.com") and must not surface as a URL.
    const endpointURL = catInfo['dcat:endpointURL'] || '';
    const hasEndpoint = endpointURL.trim().length > 0;
    const activation_status = hasEndpoint;
    const is_in_app = hasEndpoint;
    const is_external = hasEndpoint;
    const is_api = hasEndpoint;

    // 8) Collect thumbnail URLs “as-is” (compact or expanded foaf:thumbnail)
    const imageUrls: string[] = [];
    const catThumbnail = getThumbnailUrl(catInfo);
    if (catThumbnail) imageUrls.push(catThumbnail);
    const creatorThumbnail = getThumbnailUrl(getCreator(catInfo));
    if (creatorThumbnail) imageUrls.push(creatorThumbnail);
    const images = {
      '@id': `${serviceId}/images`,
      '@type': 'ldp:Container' as const,
      'ldp:contains': imageUrls.map(url => ({
        // Keep the URL exactly as-is
        '@id': `${opts.temsImageBase}${encodeURIComponent(
          url.split('/').pop() || '0',
        )}/`,
        url: url,
        iframe: false, // Assuming no iframes in this case
        name: url.split('/').pop() || 'image',
        '@type': 'tems:Image' as const,
      })),
    };

    // 9) contact_url ← dcat:endpointDescription; documentation_url ← same or "-"
    const contact_url = catInfo['dcat:endpointDescription'] || '';
    const documentation_url = contact_url || '';
    let service_url = endpointURL;

    // Log if service URL is missing from dcat:service
    if (!service_url) {
      console.warn(
        '[FederatedCatalogueStore] dcat:endpointURL is missing from dcat:service. Available fields:',
        Object.keys(catInfo),
      );
    }

    const parsedServiceUrl = parseAddress(service_url);
    if (parsedServiceUrl?.hostname === 'demo.isan.org') {
      service_url = parsedServiceUrl.origin;
    }

    // 10) Map provider:
    //     - If we used "dcat:service", pick gax-core:operatedBy
    //     - If we used "nested-service", check operatedBy first, then offeredBy as fallback
    //     - If we used "dcat:dataset", pick gax-core:offeredBy
    let providerRef: string;
    if (usedKey === 'service') {
      providerRef = cs['gax-core:operatedBy']?.['@id'] || '';
    } else if (usedKey === 'nested-service' || usedKey === 'nested-dataset') {
      // For nested blocks, prefer operatedBy but fallback to offeredBy
      providerRef =
        cs['gax-core:operatedBy']?.['@id'] ||
        cs['gax-core:offeredBy']?.['@id'] ||
        '';
    } else {
      providerRef = cs['gax-core:offeredBy']?.['@id'] || '';
    }
    const providerSlug =
      providerRef.split(':').pop() + String(Math.random()) || '0';
    const creator = getCreator(catInfo);
    const providerLogo = getThumbnailUrl(creator);
    const provider = {
      '@id': `${opts.temsProviderBase}${encodeURIComponent(providerSlug)}/`,
      '@type': 'tems:Provider',
      name: pickKey(creator, FOAF_NAME_KEYS) || '',
      image: {
        '@id': `${opts.temsImageBase}${encodeURIComponent(
          providerLogo.split('/').pop() || '0',
        )}/`,
        '@type': 'tems:Image',
        iframe: false, // Assuming no iframes in this case
        url: providerLogo,
        name: providerLogo.split('/').pop() || 'provider-logo',
      },
    };

    // 11) data_offers: leave empty for now
    const data_offers: any[] = [];

    // 12) Extract contract negotiation fields for Dataspace Protocol support
    const counterPartyAddress = cs['dcat:endpointURL'];
    const counterPartyId = cs['dspace:participantId'] || cs['participantId'];

    // Asset ID: strip urn:uuid: prefix from the credentialSubject @id
    const assetId = this.stripUrnPrefix(cs['@id'], 'urn:uuid:');

    // Dataset ID and policy: only available when dcat:dataset is present
    let datasetId: string | undefined;
    let policy: any | undefined;
    let policies: any[] = [];

    if (cs['dcat:dataset'] && cs['dcat:dataset'].length > 0) {
      const dataset = cs['dcat:dataset'][0];

      // Strip urn:uuid: prefix from dataset @id
      if (dataset['@id']) {
        datasetId = this.stripUrnPrefix(dataset['@id'], 'urn:uuid:');
      }

      // Extract and process policy/policies if present
      if (dataset['odrl:hasPolicy']) {
        const rawPolicy = dataset['odrl:hasPolicy'];

        // Helper to process a single policy
        const processSinglePolicy = (policyObj: any) => {
          // Deep clone the policy and strip urn:tems: from all @id properties
          const processedPolicy = this.stripTemsUrnFromPolicy(
            JSON.parse(JSON.stringify(policyObj)),
          );

          // Strip urn:uuid: prefix from the policy @id (EDC expects raw offer ID, not URN)
          if (processedPolicy['@id']) {
            processedPolicy['@id'] = this.stripUrnPrefix(
              processedPolicy['@id'],
              'urn:uuid:',
            );
          }

          // Add the target field pointing to the dataset ID (with urn:uuid: prefix stripped)
          if (datasetId) {
            processedPolicy.target = datasetId;
          }

          return processedPolicy;
        };

        // Handle both single policy and array of policies
        if (Array.isArray(rawPolicy)) {
          policies = rawPolicy.map(processSinglePolicy);
          // Use first policy as default for backwards compatibility
          policy = policies[0];
        } else {
          policy = processSinglePolicy(rawPolicy);
          policies = [policy];
        }
      }
    }

    // DEBUG: Log policy processing results
    console.log(
      '[FederatedCatalogueStore] 🔍 Policy processing for',
      name,
      ':',
      {
        hasPolicy: !!policy,
        policiesCount: policies.length,
        policy: policy
          ? { '@id': policy['@id'], hasTarget: !!policy.target }
          : null,
        policies: policies.map(p => ({
          '@id': p['@id'],
          hasTarget: !!p.target,
        })),
      },
    );

    // 13) Assemble the Destination object
    const dest: Destination = {
      '@id': serviceId,
      creation_date,
      update_date,
      name,
      description,
      long_description,
      categories,
      activation_status,
      activation_date: null,
      licence: null,
      is_in_app,
      is_external,
      is_api,
      images,
      release_date: null,
      last_update: null,
      developper: null,
      contact_url,
      documentation_url,
      url: service_url,
      provider,
      data_offers,
      '@type': type,
      // Contract negotiation fields (only included if available)
      ...(counterPartyAddress && { counterPartyAddress }),
      ...(counterPartyId && { counterPartyId }),
      ...(assetId && { assetId }),
      ...(datasetId && { datasetId }),
      ...(policy && { policy }),
      ...(policies.length > 0 && { policies }), // Store all available policies
    };

    console.log(
      '[FederatedCatalogueStore] 🔍 Destination object contract fields:',
      {
        hasPolicy: 'policy' in dest,
        hasPolicies: 'policies' in dest,
        policiesValue: (dest as any).policies,
      },
    );

    return dest;
  }
}

export class FederatedCatalogueStoreAdapter {
  private constructor() {}

  private static validateConfiguration(cfg: StoreConfig): void {
    const requiredFields = [
      'temsServiceBase',
      'temsCategoryBase',
      'temsImageBase',
      'temsProviderBase',
    ] as const;

    const missingFields = requiredFields.filter(field => !cfg[field]);

    if (missingFields.length > 0) {
      throw new Error(
        `[FederatedCatalogueStoreAdapter] Missing required configuration fields: ${missingFields.join(', ')}`,
      );
    }
  }

  public static getStoreInstance(cfg?: StoreConfig): IStore<any> {
    if (!cfg) {
      throw new Error(
        '[FederatedCatalogueStoreAdapter] configuration is required',
      );
    }

    FederatedCatalogueStoreAdapter.validateConfiguration(cfg);
    // Always create a new instance to support multiple stores with different configs
    return new FederatedCatalogueStore(cfg);
  }
}
