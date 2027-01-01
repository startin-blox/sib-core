import type * as JSONLDContextParser from 'jsonld-context-parser';
import PubSub from 'pubsub-js';
import {
  AuthFetchResolver,
  DEFAULT_AUTH_SELECTORS,
} from '../../auth/AuthFetchResolver.ts';
import type { ServerSearchOptions } from '../../shared/options/server-search.ts';
import { appendServerSearchToIri } from '../../shared/options/server-search.ts';
import {
  type StoreSubscriber,
  Subscriptions,
} from '../../shared/subscriptions.ts';
import type { IStore, Resource } from '../../shared/types.ts';

import {
  doesResourceContainList,
  getRawContext,
  mergeContexts,
  normalizeContext,
} from '../../../store-helpers.ts';
import type {
  CacheEntryStatus,
  CacheManagerInterface,
  CacheSetOptions,
  CacheSubscription,
  CacheSubscriptionKind,
} from '../../cache/CacheManager.ts';
import { InMemoryCacheManager } from '../../cache/InMemory.ts';
import type { ContextSource } from '../../contexts/index.ts';
import {
  createContextParser,
  registerContext as registerContextDocument,
} from '../../contexts/index.ts';
import { platform } from '../../platform/index.ts';
import type { SearchProvider } from '../../search/SearchProvider.ts';
import { SolidIndexingSearchProvider } from '../../search/SolidIndexingSearchProvider.ts';
import type { ServerPaginationOptions } from '../../shared/options/server-pagination.ts';
import { appendServerPaginationToIri } from '../../shared/options/server-pagination.ts';
import { flattenAndCompact } from './flatten-and-compact.ts';

const RDF_CONTENT_TYPES = [
  'application/ld+json',
  'application/json',
  'application/rdf+xml',
  'text/turtle',
  'application/n-triples',
  'application/n-quads',
  'text/n3',
  'application/trig',
];

// sib: 'http://cdn.startinblox.com/owl/ttl/vocab.ttl#',
export const base_context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  doap: 'http://usefulinc.com/ns/doap#',
  ldp: 'http://www.w3.org/ns/ldp#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  geo: 'http://www.w3.org/2003/01/geo/wgs84_pos#',
  acl: 'http://www.w3.org/ns/auth/acl#',
  hd: 'http://cdn.startinblox.com/owl/ttl/vocab.ttl#',
  sib: 'http://cdn.startinblox.com/owl/ttl/vocab.ttl#',
  dcat: 'http://www.w3.org/ns/dcat#',
  dct: 'http://purl.org/dc/terms/',
  tems: 'https://cdn.startinblox.com/owl/tems.jsonld#',
  name: 'rdfs:label',
  deadline: 'xsd:dateTime',
  lat: 'geo:lat',
  lng: 'geo:long',
  jabberID: 'foaf:jabberID',
  permissions: 'acl:accessControl',
  mode: 'acl:mode',
  view: 'acl:Read',
  change: 'acl:Write',
  add: 'acl:Append',
  delete: 'acl:Delete',
  control: 'acl:Control',
};

/**
 * DSP Headers for protected index access
 */
export interface DSPHeaders {
  agreementId?: string; // DSP-AGREEMENT-ID header
  participantId?: string; // DSP-PARTICIPANT-ID header
  consumerConnectorUrl?: string; // DSP-CONSUMER-CONNECTORURL header
}

export interface IndexQueryOptions {
  dataSrcProfile?: string;
  dataSrcIndex?: string;
  indexData?: object; // Direct JSON-LD index data (alternative to dataSrcIndex URL)
  dataRdfType: string;
  filterValues: Record<string, any>;
  exactMatchMapping?: Record<string, boolean>; // Mapping of property names to exact match flags
  dspHeaders?: DSPHeaders; // DSP authentication headers for protected indexes
  skipResourceFetch?: boolean; // If true, return resource IDs only (as {\"@id\": string} objects) without fetching full resources
}

// New interface for conjunction queries
export interface ConjunctionQueryOptions {
  dataSrcProfile?: string;
  dataSrcIndex: string;
  dataRdfType: string;
  filterValues: Record<string, any>; // Multiple fields
  useConjunction?: boolean; // Flag to enable conjunction strategy
  exactMatchMapping?: Record<string, boolean>; // Mapping of property names to exact match flags
  dspHeaders?: DSPHeaders; // DSP authentication headers for protected indexes
}

export interface IndexQueryResult {
  '@id': string;
  '@type': string;
}

export interface IndexQueryContainer {
  '@context': string;
  '@type': string;
  '@id': string;
  'ldp:contains': any[];
}

/** A page or a search of a container, asked to the server */
interface PageRequest {
  /** Id asked for, without the page and search parameters */
  id: string;
  /** Cache key of the request: the id with its parameters */
  key: string;
  /** Absolute IRI which is fetched */
  iri: string;
  parentId?: string;
}

/** Answers which forbid to serve the cached copy of a resource */
const REFUSED_STATUSES = [401, 403, 404, 410];

/**
 * After a refresh told the components about a change, what they read again is
 * not refreshed again during this time: data which differs on each response
 * would otherwise be fetched in a loop.
 */
const REVALIDATION_PAUSE = 5000;

/** How a fetched graph takes the place of the cached one */
interface Refresh {
  /** The fetched resource replaces the cached one instead of being merged */
  replace: boolean;
  /** Filled with the keys whose cached data changed */
  changed?: Set<string>;
}

/** Comparable form of cached data, whatever the order of its properties */
const snapshot = (resource: any): string | undefined =>
  JSON.stringify(resource?.getResourceData?.(), (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort())
      : value,
  );

/** Subscription under which every cached page is listed */
const ALL_PAGES = '*';

// Proxy of each cached data object, so that an in-memory cache, which returns
// the same object on each read, always gives the same proxy.
const proxies = new WeakMap<object, any>();

export class LdpStore implements IStore<Resource> {
  cache: CacheManagerInterface;
  subscriptionIndex: Map<string, any>; // index of all the containers per resource
  subscriptionVirtualContainersIndex: Map<string, any>; // index of all the containers per resource
  private pageIndex = new Map<string, any>(); // cached pages per container
  loadingList: Set<string>;
  readonly subscriptions = new Subscriptions();
  headers: object;
  fetch: (
    input: RequestInfo,
    init?: RequestInit | undefined,
  ) => Promise<Response>;
  contextParser: JSONLDContextParser.ContextParser;
  private searchProvider: SearchProvider;
  private cleanupAuth?: () => void;
  private mergeQueue: Promise<unknown> = Promise.resolve();
  private _session?: Promise<any>;
  /**
   * True once data went through this store: its cache cannot be replaced
   * anymore without losing what was already loaded.
   */
  private _dataRequested = false;
  private readPolicy: ReadPolicy;
  private staleKeys = new Set<string>(); // cached data which is out of date
  private revalidating = new Set<string>();
  private revalidationPauses = new Map<string, number>();
  /** Number of writes and removals: a refresh started before one is dropped */
  private invalidations = 0;

  constructor(private storeOptions: StoreOptions) {
    this._session = this.storeOptions.session;
    this.readPolicy = this.storeOptions.readPolicy ?? 'network-first';
    this.cache = this.storeOptions.cacheManager ?? new InMemoryCacheManager();
    this.subscriptionIndex = new Map();
    this.subscriptionVirtualContainersIndex = new Map();
    this.loadingList = new Set();
    this.headers = {
      Accept: 'application/ld+json',
      'Content-Type': 'application/ld+json',
      'Cache-Control': 'must-revalidate',
    };
    this.contextParser = createContextParser();
    // Create a headers-aware data fetcher for the search provider
    // This wrapper properly passes DSP headers for protected resource access
    const headersAwareDataFetcher = (
      id: string,
      customHeaders?: Record<string, string>,
    ): Promise<any> => {
      return this.getData(
        id,
        undefined, // context
        undefined, // parentId
        undefined, // localData
        // A protected resource is authorized by the headers of the request:
        // what the cache got with other ones does not answer
        customHeaders !== undefined, // forceFetch
        undefined, // serverPagination
        undefined, // serverSearch
        customHeaders, // headers - DSP headers for protected resources
      );
    };
    this.searchProvider = new SolidIndexingSearchProvider(
      headersAwareDataFetcher,
      this,
    );

    if (this.storeOptions.fetchMethod) {
      this.fetch = this.storeOptions.fetchMethod.bind(globalThis);
    } else {
      // Fallback: if no authFetchProvider provided within options, use the old lookUpAuthFetch approach
      const authFetch = AuthFetchResolver.getAuthFetch();
      this.fetch = authFetch.bind ? authFetch.bind(globalThis) : authFetch;
      this.cleanupAuth = AuthFetchResolver.onAuthActivated(
        this.resolveFetch.bind(this),
      );
    }
    if (!this.fetch) {
      this.fetch = fetch;
    }
    const event = new CustomEvent('sib-core:loaded', {
      bubbles: true,
      composed: true,
      detail: { store: this },
    });
    platform.appEvents.dispatchEvent(event);
  }

  /**
   * Session of the auth element (sib-auth-oidc or sib-auth), looked up on each
   * access so that an element defined or a login made later is taken into
   * account. Undefined when there is no auth element.
   */
  get session(): Promise<any> | undefined {
    if (this._session) return this._session;

    const authElement = AuthFetchResolver.findAuthElement();
    if (authElement) return Promise.resolve((authElement as any).session);

    // In the DOM but not defined yet: wait for its definition
    const pending = platform.querySelector(DEFAULT_AUTH_SELECTORS.join());
    if (!pending || customElements.get(pending.localName)) return undefined;
    return customElements
      .whenDefined(pending.localName)
      .then(() => (pending as any).session);
  }

  set session(session: Promise<any> | undefined) {
    this._session = session;
  }

  /**
   * Return the user session information
   */
  async getSession() {
    return await this.session;
  }

  /**
   * Initialize the custom getter
   */
  async initGetter() {
    const { CustomGetter } = await import('./custom-getter.ts');
    return CustomGetter;
  }

  disconnectedCallback() {
    this.cleanupAuth?.();
  }

  /**
   * Answer a context URL with a document of the application instead of the
   * network. The URL stays an identifier: it is not changed in the data.
   *
   * @param url - the URL of the context
   * @param source - the document, or a function which gives it
   */
  registerContext(url: string, source: ContextSource) {
    registerContextDocument(url, source);
  }

  /**
   * Take the options of a `StoreService.init` call made after this store was
   * created: importing the package creates the default store, so this is how
   * an application chooses its cache. Nothing can be applied once data went
   * through the store, which would lose what was already loaded.
   *
   * @param options - options of the configuration
   * @returns the names of the options which could not be applied
   */
  applyOptions(options: StoreOptions): string[] {
    if (this._dataRequested) return Object.keys(options);

    const applied = new Set<string>();
    if (options.cacheManager) {
      this.cache = options.cacheManager;
      applied.add('cacheManager');
    }
    if (options.fetchMethod) {
      // An explicit fetch method replaces the one of the auth element
      this.fetch = options.fetchMethod.bind(globalThis);
      this.cleanupAuth?.();
      this.cleanupAuth = undefined;
      applied.add('fetchMethod');
    }
    if (options.readPolicy) {
      this.readPolicy = options.readPolicy;
      applied.add('readPolicy');
    }
    if (options.session) {
      this._session = options.session;
      applied.add('session');
    }
    return Object.keys(options).filter(name => !applied.has(name));
  }

  /**
   * Fetch data and cache it
   * @param id - uri of the resource to fetch
   * @param context - context used to expand id and predicates when accessing the resource
   * @param parentId - uri of the parent caller used to expand uri for local files
   * @param localData - data to put in cache
   * @param forceFetch - force the fetch of data
   * @param serverPagination - Server pagination options
   * @param serverSearch - Server search options
   * @param predicateName - predicate name if we target a specific predicate from the resource, useful for arrays
   *
   * @returns The fetched resource
   *
   * @async
   */
  async getData(
    id: string,
    context?: object | [],
    parentId?: string,
    localData?: object,
    forceFetch?: boolean,
    serverPagination?: ServerPaginationOptions,
    serverSearch?: ServerSearchOptions,
    headers?: object,
    bypassLoadingList?: boolean,
  ): Promise<Resource | null> {
    this._dataRequested = true;
    let key = id;
    if (serverPagination) {
      key = appendServerPaginationToIri(key, serverPagination);
    }

    if (serverSearch) {
      key = appendServerSearchToIri(key, serverSearch);
    }
    // Loads with different headers must not wait for the answer of each other
    const loadKey = headers ? `${key} ${JSON.stringify(headers)}` : key;
    // A persistent cache is slow enough for another call to load the resource
    // while the cache is checked: get its result, not to fetch it a second time
    let loaded: { resource: any } | undefined;
    // The cached resource is too old: the fetched one replaces it
    let expired = false;
    const onReady = this.resolveResource(loadKey, resource => {
      loaded = { resource };
    });
    platform.events.addEventListener('resourceReady', onReady);
    try {
      if (localData == null && !this.loadingList.has(loadKey)) {
        const status = await this.getCacheStatus(key);
        // Kept until the answer of the server: it is served if there is none
        expired = status === 'stale';
        const revalidate =
          this.readPolicy === 'stale-while-revalidate' &&
          !forceFetch &&
          !headers &&
          !this._isLocalId(id);
        if (status === 'fresh' || (expired && revalidate)) {
          const resource: any = await this.get(key);
          // A page must be one, and must not be older than the last write
          const usable = key === id || resource?.isCurrentPage?.();
          // if resource is not complete, re-fetch it
          if (resource?.isFullResource?.() && usable && !forceFetch) {
            if (revalidate) {
              this._revalidate(
                id,
                key,
                context ?? resource.clientContext,
                parentId,
                serverPagination,
                serverSearch,
                expired,
              );
            }
            return await resource;
          }
        }
      }
    } catch (error) {
      // The cache is unusable: log the error and fetch the resource
      console.error(id, error);
    } finally {
      platform.events.removeEventListener('resourceReady', onReady);
    }
    if (loaded && localData == null && !forceFetch) return loaded.resource;
    return new Promise(async resolve => {
      try {
        platform.events.addEventListener(
          'resourceReady',
          this.resolveResource(loadKey, resolve),
        );

        if (!bypassLoadingList) {
          if (this.loadingList.has(loadKey)) return;
          this.loadingList.add(loadKey);
        }

        // Generate proxy
        const clientContext = await this.contextParser.parse(
          getRawContext(context),
        );

        let resource: any = null;
        let failure: unknown;
        if (this._isLocalId(id)) {
          if (localData == null) localData = {};
          localData['@id'] = id;
          resource = localData;
        } else
          try {
            resource =
              localData ||
              (await this.fetchData(
                id,
                clientContext,
                parentId,
                serverPagination,
                serverSearch,
                headers,
                error => {
                  failure = error;
                },
              ));
          } catch (error) {
            console.error(id, error);
            failure = error;
          }
        if (!resource) {
          const cached = headers ? null : await this._fallback(key, failure);
          this.loadingList.delete(loadKey);
          platform.events.dispatchEvent(
            new CustomEvent('resourceReady', {
              detail: {
                id: loadKey,
                resource: cached,
                fetchedResource: null,
                error: cached ? undefined : failure,
                stale: !!cached,
                store: this,
              },
            }),
          );
          return;
        }

        await this._cacheFetched(
          resource,
          clientContext,
          id,
          key,
          parentId,
          serverPagination,
          serverSearch,
          { replace: expired },
        );
        this.staleKeys.delete(key);
        this.loadingList.delete(loadKey);
        const finalResource = await this.get(key);
        platform.events.dispatchEvent(
          new CustomEvent('resourceReady', {
            detail: {
              id: loadKey,
              resource: finalResource,
              fetchedResource: resource,
              store: this,
            },
          }),
        );
      } catch (error) {
        // Context parsing or caching failed: settle like a failed fetch does,
        // so that the callers and the loading list never stay stuck
        console.error(id, error);
        const cached = headers ? null : await this._fallback(key, error);
        this.loadingList.delete(loadKey);
        platform.events.dispatchEvent(
          new CustomEvent('resourceReady', {
            detail: {
              id: loadKey,
              resource: cached,
              fetchedResource: null,
              error: cached ? undefined : error,
              stale: !!cached,
              store: this,
            },
          }),
        );
        resolve(cached);
      }
    });
  }

  /**
   * Cache a fetched graph, with the context of the application completed by
   * the one of the server
   */
  private async _cacheFetched(
    resource: any,
    context: JSONLDContextParser.JsonLdContextNormalized,
    id: string,
    key: string,
    parentId: string | undefined,
    serverPagination: ServerPaginationOptions | undefined,
    serverSearch: ServerSearchOptions | undefined,
    refresh: Refresh,
  ) {
    const rawCtx = resource['@context'] || base_context;
    const normalizedRawContext: JSONLDContextParser.JsonLdContextNormalized =
      await this.contextParser.parse(Array.isArray(rawCtx) ? rawCtx : [rawCtx]);
    const clientContext = normalizeContext(
      mergeContexts(context, normalizedRawContext),
    );
    const serverContext = await this.contextParser.parse([
      resource['@context'] || base_context,
    ]);

    // Without an @id, the fetched resource cannot be told apart in the graph
    if (refresh.replace && !(resource['@id'] || resource.id) && key === id)
      await this.cache.delete(key);

    // Cache proxy
    await this.cacheGraph(
      resource,
      clientContext,
      serverContext,
      parentId ? parentId : key,
      serverPagination,
      serverSearch,
      key === id
        ? undefined
        : this._pageRequest(id, key, clientContext, parentId),
      refresh,
    );
  }

  /**
   * Cached resource which answers a failed request, marked as stale. There is
   * none when the server refused the resource or said it does not exist.
   * @param key - cache key of the request
   * @param failure - why the request failed
   */
  private async _fallback(key: string, failure: any): Promise<any> {
    if (!failure || REFUSED_STATUSES.includes(failure.status)) return null;
    try {
      const resource: any = await this.get(key);
      const data = resource?.getResourceData?.();
      // A resource which is only referenced was never seen
      const permissions = resource?.getExpandedPredicate?.('permissions');
      const seen =
        data && Object.keys(data).some(p => p !== '@id' && p !== permissions);
      if (!seen) return null;
      this.staleKeys.add(key);
      return resource;
    } catch (error) {
      console.error(key, error);
      return null;
    }
  }

  /**
   * Fetch again a resource which was answered from the cache, and notify the
   * components when it changed, disappeared, or became stale or up to date
   */
  private async _revalidate(
    id: string,
    key: string,
    context: object | [] | undefined,
    parentId?: string,
    serverPagination?: ServerPaginationOptions,
    serverSearch?: ServerSearchOptions,
    expired = false,
  ) {
    if (this.revalidating.has(key)) return;
    if (Date.now() < (this.revalidationPauses.get(key) ?? 0)) return;
    this.revalidating.add(key);
    // Before the first `await`: the caller must see it with the answer
    if (expired) this.staleKeys.add(key);
    const started = this.invalidations;
    const wasStale = this.isStale(key);
    const changed = new Set<string>();
    let failure: any;
    try {
      const clientContext = await this.contextParser.parse(
        getRawContext(context),
      );
      const resource = await this.fetchData(
        id,
        clientContext,
        parentId,
        serverPagination,
        serverSearch,
        undefined,
        error => {
          failure = error;
        },
      );
      if (resource) {
        // A write, a removal or a logout made meanwhile wins over this answer
        if (started !== this.invalidations || !(await this.cache.has(key)))
          return;
        await this._cacheFetched(
          resource,
          clientContext,
          id,
          key,
          parentId,
          serverPagination,
          serverSearch,
          { replace: true, changed },
        );
        this.staleKeys.delete(key);
      }
    } catch (error) {
      console.error(id, error);
      failure = error;
    } finally {
      this.revalidating.delete(key);
    }

    try {
      if (failure) await this._fallback(key, failure);
      // Refused or gone: `fetchData` removed it
      if (!(await this.cache.has(key))) changed.add(key);
      if (changed.size === 0 && wasStale === this.isStale(key)) return;

      const ids = new Set([id, key, ...changed]);
      for (const changedId of [...ids]) {
        for (const containerId of await this._getSubscribers(
          'container',
          changedId,
        ))
          ids.add(containerId);
      }
      for (const notified of ids)
        this.revalidationPauses.set(notified, Date.now() + REVALIDATION_PAUSE);
      this.notifyResources([...ids]);
    } catch (error) {
      console.error(id, error);
    }
  }

  /**
   * Remove from the cache a resource the server refused or does not have
   * @param refs - the ids it can be cached under
   */
  private async _removeRefused(refs: string[]) {
    try {
      await this._queueWrite(async () => {
        for (const ref of new Set(refs)) await this.clearCache(ref);
      });
    } catch (error) {
      console.error(refs[0], error);
    }
  }

  /**
   * Tells whether the cached data of a resource is out of date: its last
   * request failed, or it expired and is being fetched again.
   *
   * @param id - id of the resource
   */
  isStale(
    id: string,
    serverPagination?: ServerPaginationOptions,
    serverSearch?: ServerSearchOptions,
  ): boolean {
    if (serverPagination) {
      id = appendServerPaginationToIri(id, serverPagination);
    }
    if (serverSearch) {
      id = appendServerSearchToIri(id, serverSearch);
    }
    return this.staleKeys.has(id);
  }

  subscribe(id: string, callback: StoreSubscriber): () => void {
    return this.subscriptions.subscribe(id, callback);
  }

  /**
   * Resource from the cache, or fetched. Unlike `getData`, which resolves with
   * null, it rejects when the resource cannot be loaded.
   *
   * @param id - id of the resource
   * @returns the resource, null when there is none
   */
  async loadResource(id: string): Promise<Resource | null> {
    // A local resource only exists once set: `getData` would create it
    if (this._isLocalId(id)) return this.get(id);

    let failure: unknown;
    const listener = (event: Event) => {
      const { detail } = event as CustomEvent;
      if (detail.store === this && detail.id === id) failure = detail.error;
    };
    platform.events.addEventListener('resourceReady', listener);
    try {
      const resource = await this.getData(id);
      if (failure) throw failure;
      return resource ?? null;
    } finally {
      platform.events.removeEventListener('resourceReady', listener);
    }
  }

  async fetchAuthn(iri: string, options: any) {
    if (!this.fetch) {
      console.warn('No fetch method available');
    }
    return await this.fetch(iri, options);
  }

  /**
   * Fetch resource
   * @param id - id of the resource
   * @param context - context used to expand id
   * @param idParent - id of the caller resource. Needed to expand id
   * @param serverPagination - Server pagination query params
   * @param serverSearch - Server search query params
   * @param headers - additional headers of the request
   * @param onFailure - told why there is no data, unless it does not exist
   * @returns data in json
   */
  async fetchData(
    id: string,
    context: JSONLDContextParser.JsonLdContextNormalized | null = null,
    parentId = '',
    serverPagination?: ServerPaginationOptions,
    serverSearch?: ServerSearchOptions,
    headers?: object,
    onFailure?: (error: Error) => void,
  ) {
    this._dataRequested = true;
    let iri = this._getAbsoluteIri(id, context, parentId);
    if (serverPagination)
      iri = appendServerPaginationToIri(iri, serverPagination);
    if (serverSearch) iri = appendServerSearchToIri(iri, serverSearch);

    let requestHeaders = {
      ...this.headers,
      'accept-language': this._getLanguage(),
      // 'Prefer' : 'return=representation; max-triple-count="100"' // Commenting out for now as it raises CORS errors
    };

    // Add custom headers if provided
    if (headers) requestHeaders = { ...requestHeaders, ...headers };

    /**
     * Fetch data with authentication if available (sib-auth)
     * @param iri - iri to call
     * @param options - options of the request
     * @returns - response
     */
    return this.fetchAuthn(iri, {
      method: 'GET',
      headers: requestHeaders,
      credentials: 'include',
    }).then(async response => {
      if (!response.ok) {
        const { status } = response;
        if (REFUSED_STATUSES.includes(status)) {
          let key = id;
          if (serverPagination)
            key = appendServerPaginationToIri(key, serverPagination);
          if (serverSearch) key = appendServerSearchToIri(key, serverSearch);
          await this._removeRefused([key, id, iri]);
        }
        if (status !== 404 && status !== 410)
          onFailure?.(Object.assign(new Error(`HTTP ${status}`), { status }));
        return;
      }
      const contentType = (
        response.headers.get('content-type') || ''
      ).toLowerCase();
      if (!RDF_CONTENT_TYPES.some(type => contentType.includes(type))) {
        console.warn(
          `Store: skipping non-RDF response (${contentType}) for ${iri}`,
        );
        onFailure?.(new Error(`Non-RDF response (${contentType})`));
        return;
      }
      return response.json();
    });
  }

  /**
   * Cache the whole graph
   * @param resource - graph fetched
   * @param clientContext - context of the client app
   * @param parentContext - context of the server
   * @param parentId - id of the parent caller
   * @param serverPagination - Server pagination query params
   * @param serverSearch - Server search query params
   * @param page - the request, when it is the one of a page or a search
   */
  async cacheGraph(
    resources: any,
    clientContext: JSONLDContextParser.JsonLdContextNormalized,
    parentContext: object,
    parentId: string,
    serverPagination?: ServerPaginationOptions,
    serverSearch?: ServerSearchOptions,
    page?: PageRequest,
    refresh?: Refresh,
  ) {
    this._dataRequested = true;
    // Flatten and compact the graph, which is an issue with large containers having child permissions serialized
    // Because
    // That strategy cannot work for containers
    // As we loose the capability to apply the proper parentId to the permissions blank nodes which are moved
    // At top level of the graph
    // So either we do not modify the key of the blank nodes to force them into the cache
    // Either we modify it by adding the parentId and we end up with
    // a lot of cached permissions objects associated with the container top resource (like xxxxx/circles/)
    const customGetter = await this.initGetter();
    const emptyResource: any = customGetter.getEmptyResource(
      resources['@id'],
      clientContext,
      parentContext,
      this,
    );
    const emptyData: any = this._toCacheData(emptyResource);
    if (!page) await this.cache.linkUrlWithId(parentId, emptyData);
    // The URL of a page must not lead to the container, which is only created
    // when missing: what is cached for it is not replaced by an empty resource
    else if (emptyData['@id'] && !(await this.cache.has(emptyData['@id'])))
      await this.cache.set(emptyData['@id'], emptyData, { partial: true });
    const compactedResources: any[] = await flattenAndCompact(resources);
    // Only the fetched resource itself is a complete fetch: the other nodes of
    // the graph are partial data merged into what is cached, which must not
    // make an older copy fresh again.
    const fetchedId = resources['@id'] || resources.id;
    const expandedFetchedId =
      fetchedId && normalizeContext(parentContext as any).expandTerm(fetchedId);

    for (const resource of compactedResources) {
      const id = resource['@id'] || resource.id;
      let key = resource['@id'] || resource.id;

      if (!key) console.warn('No key or id for resource:', resource);
      if (key === '/') key = parentId;
      if (key.startsWith('_:b')) key = key + parentId; // anonymous node -> store in cache with parentId not being a container resourceId
      // But how to handle the case where the parent is a container, we need its permissions in the cache !
      // Or maybe for containers we should refetch and only get the permissions nodes without flattening the whole container ?
      // Using a dedicated method in the custom-getter.

      // We have to add the server search and pagination attributes again here to the resource cache key
      if (
        (key === id &&
          resource['@type'] ===
            this.getExpandedPredicate('ldp:Container', clientContext)) ||
        resource['@type'] ===
          this.getExpandedPredicate('dcat:Catalog', clientContext)
      ) {
        // Add only pagination and search params to the original resource
        if (serverPagination)
          key = appendServerPaginationToIri(key, serverPagination);
        if (serverSearch) key = appendServerSearchToIri(key, serverSearch);
      }

      const customGetter = await this.initGetter();
      const resourceProxy = new customGetter(
        key,
        resource,
        clientContext,
        parentContext,
        parentId,
        serverPagination,
        serverSearch,
        this,
      ).getProxy();
      if (resourceProxy.isContainer())
        await this.subscribeChildren(resourceProxy, id);

      const isFetched = id === fetchedId || id === expandedFetchedId;
      if (page && isFetched) {
        const before = refresh?.changed && snapshot(await this.get(page.key));
        await this._cachePage(page, id, resourceProxy);
        if (before !== (refresh?.changed && snapshot(resourceProxy)))
          refresh?.changed?.add(page.key);
        continue;
      }

      const replace = !!(refresh?.replace && fetchedId && isFetched);
      await this._mergeIntoCache(
        key,
        resourceProxy,
        !replace && (!fetchedId || id !== fetchedId),
        replace,
        refresh?.changed,
      );
    }
  }

  /**
   * Put proxy in cache
   * @param key
   * @param resourceProxy
   * @param options - `partial` when the proxy is data merged into the cached
   * resource, and must not make it fresh again
   */
  async cacheResource(
    key: string,
    resourceProxy: any,
    options?: CacheSetOptions,
  ) {
    this._dataRequested = true;
    await this.cache.set(key, this._toCacheData(resourceProxy), options);
  }

  /**
   * Plain data to store for a proxy
   * @param resourceProxy
   */
  private _toCacheData(resourceProxy: any) {
    const data = resourceProxy.toCacheData?.();
    if (!data) return resourceProxy;
    proxies.set(data, resourceProxy);
    return data;
  }

  /**
   * Cache the resource, merged with the cached one if any. Merges are queued:
   * with a persistent cache, two concurrent ones would each start from their own
   * copy, and the last one saved would discard the other.
   * @param key
   * @param resourceProxy
   * @param partial - the resource is partial data merged into the cached one,
   * and must not make it fresh again
   * @param replace - the cached resource is replaced instead of merged
   * @param changed - filled with the key when the cached data changes
   */
  private _mergeIntoCache(
    key: string,
    resourceProxy: any,
    partial = false,
    replace = false,
    changed?: Set<string>,
  ): Promise<void> {
    return this._queueWrite(async () => {
      const cached: any = await this.get(key);
      const before = changed && snapshot(cached);
      const merged = replace ? undefined : cached;
      merged?.merge(resourceProxy);
      // Save again: a persistent cache does not see changes made in memory
      await this.cacheResource(key, merged ?? resourceProxy, { partial });
      if (changed && before !== snapshot(merged ?? resourceProxy))
        changed.add(key);
    });
  }

  private _queueWrite(write: () => Promise<void>): Promise<void> {
    const done = this.mergeQueue.then(write);
    this.mergeQueue = done.catch(() => undefined);
    return done;
  }

  private _pageRequest(
    id: string,
    key: string,
    context: JSONLDContextParser.JsonLdContextNormalized,
    parentId?: string,
  ): PageRequest {
    const base = this._getAbsoluteIri(id, context, parentId ?? '');
    return { id, key, iri: base + key.slice(id.length), parentId };
  }

  /**
   * Cache a page apart from its container and from the other pages. It replaces
   * the previous one, and is listed to be found when its container changes.
   * @param page - the request of the page
   * @param id - `@id` given by the server
   * @param resourceProxy - the page
   */
  private async _cachePage(page: PageRequest, id: string, resourceProxy: any) {
    const data = resourceProxy.toCacheData();
    const serverIri = this._getAbsoluteIri(id, null, '');
    // A server can give the same @id to every page: the page is then cached
    // under the key of its request
    if (serverIri !== page.iri) data['@id'] = page.key;
    data.pageOf = page.id;

    const containers = [
      ALL_PAGES,
      serverIri,
      this._getAbsoluteIri(page.id, null, page.parentId ?? ''),
      this._getAbsoluteIri(data.resourceId, null, ''),
    ];
    const links = [...new Set(containers)].map(resourceId => ({
      kind: 'page' as const,
      resourceId,
      subscriberId: data['@id'],
    }));
    for (const { resourceId, subscriberId } of links)
      this._addSubscription(this.pageIndex, resourceId, subscriberId);
    await this.cache.addSubscriptions?.(links);

    await this._queueWrite(() => this.cacheResource(page.key, resourceProxy));
  }

  /**
   * After a write, no cached page can be trusted: an item may have entered or
   * left any of them. They stay readable, but `getData` fetches them again.
   */
  private async _outdatePages() {
    this.invalidations++;
    for (const id of await this._getSubscribers('page', ALL_PAGES)) {
      await this._queueWrite(async () => {
        const page: any = await this.get(id);
        if (page?.outdate?.())
          await this.cacheResource(id, page, { partial: true });
      }).catch(error => console.warn(id, error)); // the write itself was made
    }
  }

  /**
   * Update fetch
   * @param method - 'POST', 'PATCH', 'PUT', '_LOCAL'
   * @param resource - resource to send
   * @param id - uri to update
   * @returns - object
   */
  async _fetch(
    method: string,
    resource: object,
    id: string,
    bypassLoadingList = false,
  ): Promise<any> {
    if (method !== '_LOCAL')
      return this.fetchAuthn(id, {
        method: method,
        headers: this.headers,
        body: JSON.stringify(resource),
        credentials: 'include',
      });

    const resourceProxy = await this.get(id);
    const clientContext = resourceProxy
      ? mergeContexts(resourceProxy.clientContext, resource['@context'])
      : resource['@context'];

    await this.clearCache(id);

    if (method === '_LOCAL' && bypassLoadingList)
      await this.getData(
        id,
        clientContext,
        '',
        resource,
        false,
        undefined,
        undefined,
        undefined,
        bypassLoadingList,
      );
    else await this.getData(id, clientContext, '', resource);

    return { ok: true };
  }

  /**
   * Subscribe all the children of a container to its parent
   * @param container
   */
  async subscribeChildren(container: any, containerId: string) {
    const children = await container['listPredicate'];
    if (!children) return;

    // Save all the links of the container at once
    const subscriptions: CacheSubscription[] = [];
    for (const res of children) {
      const resourceId = res['@id'] || (res as any).id;
      this._addSubscription(this.subscriptionIndex, resourceId, containerId);
      if (resourceId && containerId)
        subscriptions.push({
          kind: 'container',
          resourceId,
          subscriberId: containerId,
        });
    }
    await this.cache.addSubscriptions?.(subscriptions);
  }

  /**
   * Update a resource
   * @param method - can be POST, PUT or PATCH
   * @param resource - content of the updated resource
   * @param id - id of the resource to update
   * @returns void
   */
  async _updateResource(
    method: string,
    resource: object,
    id: string,
    skipFetch = false,
    bypassLoadingList = false,
  ) {
    if (!['POST', 'PUT', 'PATCH', '_LOCAL'].includes(method))
      throw new Error('Error: method not allowed');
    const context = await this.contextParser.parse([
      resource['@context'] || {},
    ]); // parse context before expandTerm
    const expandedId = this._getExpandedId(id, context);
    if (!expandedId) return null;
    return this._fetch(method, resource, id, bypassLoadingList).then(
      async response => {
        if (response.ok) {
          await this._outdatePages();
          if (!skipFetch) {
            if (method !== '_LOCAL') {
              await this.clearCache(expandedId);
            } // clear cache
            // re-fetch data
            await this.getData(expandedId, resource['@context']);
            const nestedResources = await this.getNestedResources(resource, id);
            const resourcesToRefresh = await this._getSubscribers(
              'virtualContainer',
              expandedId,
            );
            const resourcesToNotify = await this._getSubscribers(
              'container',
              expandedId,
            );

            await this.refreshResources([
              ...nestedResources,
              ...resourcesToRefresh,
            ]) // refresh related resources
              .then(resourceIds =>
                this.notifyResources([
                  expandedId,
                  ...resourceIds,
                  ...resourcesToNotify,
                ]),
              ); // notify components
          }

          return response.headers?.get('Location') || null;
        }
        throw response;
      },
    );
  }

  /**
   * Clear cache and refetch data for a list of ids
   * @param resourceIds -
   * @returns - all the resource ids
   */
  async refreshResources(resourceIds: string[]) {
    this._dataRequested = true;
    const uniqueIds = Array.from(new Set(resourceIds));
    const maybe = await Promise.all(
      uniqueIds.map(
        async id => await this.cache.has(id).then(ok => (ok ? id : null)),
      ),
    );
    resourceIds = maybe.filter((id): id is string => id !== null);

    const resourceWithContexts = await Promise.all(
      resourceIds.map(async resourceId => {
        const res = await this.get(resourceId);
        return {
          id: resourceId,
          context: res?.clientContext,
        };
      }),
    );

    for (const resource of resourceWithContexts) {
      if (!this._isLocalId(resource.id)) await this.clearCache(resource.id);
    }

    await Promise.all(
      resourceWithContexts.map(async ({ id, context }) => {
        await this.getData(id, context || base_context);
      }),
    );
    return resourceIds;
  }

  /**
   * Notifies all components for a list of ids
   * @param resourceIds -
   */
  notifyResources(resourceIds: string[]) {
    resourceIds = [...new Set(resourceIds)]; // remove duplicates
    for (const id of resourceIds) PubSub.publish(id);
    this.subscriptions.notify(resourceIds);
  }

  /**
   * Return id of nested properties of a resource
   * @param resource - object
   * @param id - string
   */
  async getNestedResources(resource: object, id: string) {
    const cachedResource = await this.get(id);
    if (!cachedResource || cachedResource.isContainer?.()) return [];
    const nestedProperties: any[] = [];
    const excludeKeys = ['@context'];
    for (const p of Object.keys(resource)) {
      if (
        resource[p] &&
        typeof resource[p] === 'object' &&
        !excludeKeys.includes(p) &&
        resource[p]['@id']
      ) {
        nestedProperties.push(resource[p]['@id']);
      }
    }
    return nestedProperties;
  }

  /**
   * Freshness of the resource cached for an id: 'fresh', 'stale' or 'missing'.
   * A stale resource is still in the cache, but it is older than the maximum
   * age of the cache manager: `getData` fetches it again instead of serving it.
   *
   * @param id - id of the resource
   */
  async getCacheStatus(id: string): Promise<CacheEntryStatus> {
    this._dataRequested = true;
    if (!this.cache.getStatus)
      return (await this.cache.has(id)) ? 'fresh' : 'missing';
    return this.cache.getStatus(id);
  }

  /**
   * Returns the resource with id from the cache
   * @param id - id of the resource to retrieve
   *
   * @returns Resource (Proxy) if in the cache, null otherwise
   */
  async get(
    id: string,
    serverPagination?: ServerPaginationOptions,
    serverSearch?: ServerSearchOptions,
  ): Promise<Resource | null> {
    this._dataRequested = true;
    if (serverPagination) {
      id = appendServerPaginationToIri(id, serverPagination);
    }

    if (serverSearch) {
      id = appendServerSearchToIri(id, serverSearch);
    }

    const cached: any = await this.cache.get(id);
    if (!cached?.sibCachedGetter) return cached || null;

    let proxy = proxies.get(cached);
    if (!proxy) {
      const customGetter = await this.initGetter();
      proxy = proxies.get(cached) ?? customGetter.fromCacheData(cached, this);
      proxies.set(cached, proxy);
    }
    return proxy;
  }

  /**
   * Removes a resource from the cache
   * @param id - id of the resource to remove from the cache
   */
  async clearCache(id: string): Promise<void> {
    this._dataRequested = true;
    this.invalidations++;
    this.staleKeys.delete(id);
    if (await this.cache.has(id)) {
      // For federation, clear each source
      const resource = await this.get(id);
      const predicate = resource ? await resource['listPredicate'] : null;
      if (predicate) {
        for (const child of predicate) {
          if (child?.['@type'] && doesResourceContainList(child))
            await this.cache.delete(child['@id']);
        }
      }

      await this.cache.delete(id);
    }
    // The pages of a container are removed with it
    const iri = this._getAbsoluteIri(id, null, '');
    for (const pageId of await this._getSubscribers('page', iri))
      await this.cache.delete(pageId);
  }

  /**
   * Set data to create a local resource in a container
   * @param resource - resource to create
   * @param id - uri of the container to add resource. should start with ``
   *
   * @returns id of the posted resource
   */
  setLocalData(
    resource: object,
    id: string,
    skipFetch = false,
  ): Promise<string | null> {
    return this._updateResource('_LOCAL', resource, id, skipFetch);
  }

  /**
   * Send a POST request to create a resource in a container
   * @param resource - resource to create
   * @param id - uri of the container to add resource
   *
   * @returns id of the posted resource
   */
  post(
    resource: object,
    id: string,
    skipFetch = false,
  ): Promise<string | null> {
    return this._updateResource('POST', resource, id, skipFetch);
  }

  /**
   * Send a PUT request to edit a resource
   * @param resource - resource data to send
   * @param id - uri of the resource to edit
   *
   * @returns id of the edited resource
   */
  put(resource: object, id: string, skipFetch = false): Promise<string | null> {
    return this._updateResource('PUT', resource, id, skipFetch);
  }

  /**
   * Send a PATCH request to edit a resource
   * @param resource - resource data to send
   * @param id - uri of the resource to patch
   *
   * @returns id of the edited resource
   */
  async patch(
    resource: object,
    id: string,
    skipFetch = false,
  ): Promise<string | null> {
    return await this._updateResource('PATCH', resource, id, skipFetch);
  }

  /**
   * Send a DELETE request to delete a resource
   * @param id - uri of the resource to delete
   * @param context - can be used to expand id
   *
   * @returns id of the deleted resource
   */
  async delete(
    id: string,
    context: JSONLDContextParser.JsonLdContextNormalized | null = null,
  ) {
    const expandedId = this._getExpandedId(id, context);
    if (!expandedId) return null;
    const deleted = await this.fetchAuthn(expandedId, {
      method: 'DELETE',
      headers: this.headers,
      credentials: 'include',
    });

    const resourcesToNotify = await this._getSubscribers(
      'container',
      expandedId,
    );
    const resourcesToRefresh = await this._getSubscribers(
      'virtualContainer',
      expandedId,
    );

    if (deleted.ok) {
      await this._outdatePages();
      this.staleKeys.delete(expandedId);
      await this.cache.delete(expandedId);
      // Not published to the components, which do not expect it
      this.subscriptions.notify([expandedId]);
    }

    this.refreshResources([...resourcesToNotify, ...resourcesToRefresh]).then(
      resourceIds => this.notifyResources(resourceIds),
    );

    return deleted;
  }

  /**
   * Convert headers object to Headers
   * @param headersObject - object
   * @returns {Headers}
   */
  _convertHeaders(headersObject: object): Headers {
    const headers = new Headers();
    for (const [key, value] of Object.entries(headersObject)) {
      headers.set(key, value as string);
    }
    return headers;
  }

  _getExpandedId(
    id: string,
    context: JSONLDContextParser.JsonLdContextNormalized | null,
  ) {
    if (!context || Object.keys(context).length === 0) return id;
    return normalizeContext(context).expandTerm(id);
  }

  /**
   * Returns the expanded predicate based on provided context or the base one.
   * @param property The property to expand
   * @param context Your current context
   * @returns The fully expanded term
   */
  getExpandedPredicate(
    property: string,
    context: JSONLDContextParser.JsonLdContextNormalized | null,
  ) {
    return normalizeContext(context, base_context).expandTerm(property, true);
  }

  /**
   * Returns the compacted IRI based on provided context or the base one.
   * @param property The property to compact
   * @param context Your current context
   * @returns The compacted term
   */
  getCompactedIri(
    property: string,
    context: JSONLDContextParser.JsonLdContextNormalized | null,
  ) {
    return normalizeContext(context, base_context).compactIri(property, true);
  }

  /**
   * Check if the id is a local id
   * @param id - string
   * @returns boolean
   */
  _isLocalId(id: string) {
    return id?.startsWith('store://local.');
  }

  /**
   * Make a resource listen changes of another one
   * @param resourceId - id of the resource which needs to be updated
   * @param nestedResourceId - id of the resource which will change
   */
  subscribeResourceTo(resourceId: string, nestedResourceId: string) {
    this._addSubscription(this.subscriptionIndex, nestedResourceId, resourceId);
    this._saveSubscription('container', nestedResourceId, resourceId);
  }

  /**
   * Make a virtual container listen for changes of a resource
   * @param virtualContainerId - id of the container which needs to be updated
   * @param nestedResourceId - id of the resource which will change
   */
  subscribeVirtualContainerTo(
    virtualContainerId: string,
    nestedResourceId: string,
  ) {
    this._addSubscription(
      this.subscriptionVirtualContainersIndex,
      nestedResourceId,
      virtualContainerId,
    );
    this._saveSubscription(
      'virtualContainer',
      nestedResourceId,
      virtualContainerId,
    );
  }

  private _addSubscription(
    index: Map<string, any>,
    resourceId: string,
    subscriberId: string,
  ) {
    // The list is not copied: many resources can link to the same one
    const subscribers = index.get(resourceId);
    if (!subscribers) index.set(resourceId, [subscriberId]);
    else if (!subscribers.includes(subscriberId))
      subscribers.push(subscriberId);
  }

  /** Save a link in the cache, when it is able to keep it after a reload */
  private _saveSubscription(
    kind: CacheSubscriptionKind,
    resourceId: string,
    subscriberId: string,
  ) {
    if (!resourceId || !subscriberId) return;
    this.cache
      .addSubscriptions?.([{ kind, resourceId, subscriberId }])
      .catch(error => console.error(resourceId, error));
  }

  /**
   * Containers linked to a resource: the ones of this instance, and the ones
   * saved in the cache before a reload.
   */
  private async _getSubscribers(
    kind: CacheSubscriptionKind,
    resourceId: string,
  ): Promise<string[]> {
    const index = {
      container: this.subscriptionIndex,
      virtualContainer: this.subscriptionVirtualContainersIndex,
      page: this.pageIndex,
    }[kind];
    let saved: string[] = [];
    try {
      saved = (await this.cache.getSubscribers?.(kind, resourceId)) ?? [];
    } catch (error) {
      // Without the saved pages, the ones known by this instance are handled
      const log = kind === 'page' ? console.warn : console.error;
      log(resourceId, error);
    }
    return [...new Set<string>([...(index.get(resourceId) || []), ...saved])];
  }

  /**
   * Return absolute IRI of the resource
   * @param id
   * @param context
   * @param parentId
   */
  _getAbsoluteIri(
    id: string,
    context: JSONLDContextParser.JsonLdContextNormalized | null,
    parentId: string,
  ): string {
    let iri = normalizeContext(context, base_context).expandTerm(id); // expand if reduced ids
    if (!iri) return '';
    try {
      const baseHref = platform.baseUrl;
      const canUseParent = parentId && !parentId.startsWith('store://local');
      const base = canUseParent
        ? new URL(parentId, baseHref || undefined).href
        : baseHref;
      // An empty base would reject absolute IRIs too
      iri = new URL(iri, base || undefined).href;
    } catch (err) {
      console.log('[LDPStore _getAbsoluteIri()]', err);
    }
    return iri;
  }

  /**
   * Return language of the users
   */
  _getLanguage() {
    return (
      platform.storage.getItem('language') || platform.language.slice(0, 2)
    );
  }

  /**
   * Save the preferred language of the user
   * @param selectedLanguageCode
   */
  selectLanguage(selectedLanguageCode: string) {
    platform.storage.setItem('language', selectedLanguageCode);
  }

  /**
   * Resolve a resource loaded by this store. The `resourceReady` events of all
   * the stores share their target: the ones of the others are ignored, they
   * answer the same address with their own fetch method.
   * @param id - id of the resource to resolve
   * @param resolve - callback function
   * @returns handler function
   */
  resolveResource = (id: string, resolve) => {
    const handler = event => {
      if (event.detail.store === this && event.detail.id === id) {
        if (event.detail.resource) {
          resolve(event.detail.resource);
        } else {
          resolve(event.detail.fetchedResource);
        }
        // TODO : callback
        platform.events.removeEventListener('resourceReady', handler);
      }
    };
    return handler;
  };

  /**
   * Resolve fetch and session from auth activation event
   * @param event - sib-auth:activated event
   */
  resolveFetch = event => {
    if (event.detail.fetch) {
      this.fetch = event.detail.fetch.bind
        ? event.detail.fetch.bind(globalThis)
        : event.detail.fetch;
    }
  };

  /**
   * Query an index using SHACL shapes and return matching resources
   * @param options - Query options including data source, RDF type, and filter values
   * @returns Promise resolving to an array of matching resources
   */
  async queryIndex(options: IndexQueryOptions): Promise<any[]> {
    return this.searchProvider.query(options);
  }

  /**
   * Query multiple fields and find intersection (conjunction) of results
   * @param options - Conjunction query options with multiple filter values
   * @returns Promise<any[]> - Array of matching resources that satisfy ALL criteria
   */
  async queryIndexConjunction(
    options: ConjunctionQueryOptions,
  ): Promise<any[]> {
    return this.searchProvider.queryConjunction(options);
  }
}
