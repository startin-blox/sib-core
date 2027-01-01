import type * as JSONLDContextParser from 'jsonld-context-parser';
import type {
  CacheManagerInterface,
  CacheSetOptions,
} from '../cache/CacheManager.ts';
import type { ContextSource } from '../contexts/index.ts';
import type { KeycloakLoginOptions } from '../impl/federated-catalogue/FederatedCatalogueAPIWrapper.ts';
import type { IndexQueryOptions } from '../impl/ldp/LdpStore.ts';
import type { ServerPaginationOptions } from './options/server-pagination.ts';
import type { ServerSearchOptions } from './options/server-search.ts';
import type { StoreSubscriber } from './subscriptions.ts';

// Add the missing ConjunctionQueryOptions interface
export interface ConjunctionQueryOptions {
  dataSrcIndex: string;
  dataRdfType: string;
  filterValues: Record<string, any>;
  useConjunction: boolean;
  exactMatchMapping?: Record<string, boolean>;
}

type Permission = 'add' | 'delete' | 'change' | 'control' | 'view' | string;
type Context = Record<string, string | { '@id': string }>;
type DateTime = string;
export interface Resource extends LimitedResource {
  [key: string]: any;
}

export interface LimitedResource {
  '@id': string;
  '@type'?: string | string[] | Promise<string | string[]>;
  _originalResource?: Resource;
  properties?: string[] | Promise<string[]>;
  permissions?: Permission[];
  clientContext?: Context | Promise<Context>;
  serverContext?: Context | Promise<Context>;
  creation_date?: DateTime;
  update_date?: DateTime;
}

// export interface ResourceLdp extends LimitedResource {
//   isContainer: Function;
//   getContainerList: Function;
//   getResourceData: Function;
//   isArray: Function;
//   isFullResource: Function;
//   serverPagination: object;
//   merge: Function;
// }

export interface Container<T> extends Resource {
  'ldp:contains': T[];
}

type ListArgs = { targetType: string };
type FetchArgs = {
  id: string;
  context: object | [];
  parentId: string;
  localData?: object;
  forceFetch?: boolean;
  serverPagination?: ServerPaginationOptions;
  serverSearch?: ServerSearchOptions;
  headers?: object;
  bypassLoadingList?: boolean;
};

export type GetDataArgs = ListArgs | FetchArgs;

// TODO: T might be Resource / Container
export interface IStore<T> {
  cache: CacheManagerInterface;
  headers?: object;

  getData(...GetDataArgs): Promise<Resource | null> | Promise<Container<T>>;
  get(
    id: string,
    serverPagination?: ServerPaginationOptions,
    serverSearch?: ServerSearchOptions,
  ): Promise<Resource | null>;
  post(
    resource: object,
    id: string,
    skipFetch?: boolean,
  ): Promise<string | null>;

  put(
    resource: object,
    id: string,
    skipFetch?: boolean,
  ): Promise<string | null>;

  patch(
    resource: object,
    id: string,
    skipFetch?: boolean,
  ): Promise<string | null>;

  delete(
    id: string,
    context?: JSONLDContextParser.JsonLdContextNormalized | null,
  ): Promise<any>;
  fetchAuthn(iri: string, options: any): Promise<Response>;

  clearCache(id: string): Promise<void>;
  cacheResource(
    key: string,
    resourceProxy: any,
    options?: CacheSetOptions,
  ): Promise<void>;
  _getLanguage(): string;
  selectLanguage(selectedLanguageCode: string): void;

  subscribeResourceTo(resourceId: string, nestedResourceId: string): void;
  /**
   * Calls back each time the resource changes, until the returned function is
   * called.
   */
  subscribe(id: string, callback: StoreSubscriber): () => void;
  getExpandedPredicate(
    property: string,
    context: JSONLDContextParser.JsonLdContextNormalized | null,
  ): string | null;

  // Optional methods that some stores implement
  /**
   * Resource from the cache, or fetched. Null when there is none, and rejects
   * when it cannot be loaded.
   */
  loadResource?(id: string): Promise<Resource | null>;
  /** True when the cached data of the resource is out of date */
  isStale?(id: string): boolean;
  /**
   * Takes the options of a `StoreService.init` call made after the store was
   * created, and returns the names of the options it could not apply.
   */
  applyOptions?(options: StoreOptions): string[];
  queryIndex?(options: IndexQueryOptions): Promise<any[]>;
  setLocalData?(
    data: object,
    id: string,
    skipFetch?: boolean,
    bypassLoadingList?: boolean,
  ): Promise<string | null>;
  queryIndexConjunction?(options: ConjunctionQueryOptions): Promise<any[]>;
  /**
   * Answers a context URL with a document of the application instead of the
   * network.
   */
  registerContext?(url: string, source: ContextSource): void;
}

// Type guard functions
export function hasQueryIndex(
  store: IStore<any>,
): store is IStore<any> & { queryIndex: Function } {
  return 'queryIndex' in store && typeof store.queryIndex === 'function';
}

export function hasSetLocalData(
  store: IStore<any>,
): store is IStore<any> & { setLocalData: Function } {
  return 'setLocalData' in store && typeof store.setLocalData === 'function';
}

export function hasQueryIndexConjunction(
  store: IStore<any>,
): store is IStore<any> & { queryIndexConjunction: Function } {
  return (
    'queryIndexConjunction' in store &&
    typeof store.queryIndexConjunction === 'function'
  );
}

export enum StoreType {
  LDP = 'ldp',
  FederatedCatalogue = 'federatedCatalogue',
  FederatedCatalogueDcp = 'federatedCatalogueDcp',
  DataspaceConnector = 'dataspaceConnector',
}

export type StoreConfig = {
  type: StoreType;
  endpoint?: string;
  temsServiceBase?: string;
  temsCategoryBase?: string;
  temsImageBase?: string;
  temsProviderBase?: string;
  options?: StoreOptions;
  login?: KeycloakLoginOptions;
  // LocalStorage caching configuration (for FederatedCatalogueStore)
  enableLocalStorageMetadata?: boolean;
  cacheTTL?: number; // Cache TTL in milliseconds
  // FederatedCatalogueDcpStore: skip catalogs published by this participant
  // (case-insensitive match against catalog['dspace:participantId']).
  ownParticipantId?: string;
};

export interface StoreInstance {
  store: IStore<any>;
  config: StoreConfig;
}
