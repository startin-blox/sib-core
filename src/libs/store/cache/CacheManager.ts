import type { Resource } from '../shared/types.ts';

/**
 * Freshness of a cache entry: a stale one is still stored, but it is older
 * than the maximum age of the cache and must be fetched again.
 */
export type CacheEntryStatus = 'fresh' | 'stale' | 'missing';

export interface CacheSetOptions {
  /**
   * The resource written is partial data merged into the one which is cached:
   * an implementation which records when a resource was saved must keep the
   * time of the older data, so that a resource which is only referenced by a
   * list does not become fresh again. Only a complete fetch of the resource
   * itself, written without this option, makes it fresh again.
   */
  partial?: boolean;
}

/**
 * Kind of link between a resource and a container which must be told when it
 * changes. A `page` link goes from a container to one of its cached pages.
 */
export type CacheSubscriptionKind = 'container' | 'virtualContainer' | 'page';

export interface CacheSubscription {
  kind: CacheSubscriptionKind;
  /** Resource which changes. */
  resourceId: string;
  /** Container to tell about the change. */
  subscriberId: string;
}

export interface CacheManagerInterface {
  /**
   * Look up a resource by the URL it was fetched from.
   * Returns `undefined` if not in cache.
   */
  getByUrl(url: string): Promise<Resource | undefined>;

  /**
   * Look up a resource by its @id.
   * Returns `undefined` if not in cache.
   */
  getById(id: string): Promise<Resource | undefined>;

  /**
   * Try to resolve either an @id or a URL → @id → Resource lookup.
   * If `ref` is an @id, returns it directly; if it’s a URL, first finds the @id
   * then returns the Resource.
   */
  get(ref: string): Promise<Resource | undefined>;

  /**
   * Store a Resource under the given fetch‐URL.
   * The implementer must also record URL→@id internally so that future
   * lookups by URL work.
   */
  set(
    url: string,
    resource: Resource,
    options?: CacheSetOptions,
  ): Promise<void>;

  /**
   * “Link” a URL to a Resource that already has an @id, without re‐writing
   * the Resource itself. (Only does anything if `isUrlOrRelativePath(url)`.)
   */
  linkUrlWithId(url: string, emptyResource: Resource): Promise<void>;

  /**
   * Check for existence by @id or by URL.
   * Returns `true` if present, `false` otherwise.
   */
  has(ref: string): Promise<boolean>;

  /**
   * If you gave us a URL earlier, get back its @id; else `undefined`.
   */
  getIdByUrl(url: string): Promise<string | undefined>;

  /**
   * “How many Resources are in the cache right now?”
   */
  length(): Promise<number>;

  /**
   * Blow away every Resource **and** every URL→@id mapping.
   */
  clear(): Promise<void>;

  /**
   * Delete by @id or by URL.
   * Returns `true` if something was actually removed, `false` otherwise.
   */
  delete(idOrUrl: string): Promise<boolean>;

  /**
   * Freshness of the entry stored for an @id or a URL, when the implementation
   * records when resources are saved. An implementation which does not must
   * be considered as never expiring.
   */
  getStatus?(ref: string): Promise<CacheEntryStatus>;

  /**
   * Save links between resources and containers. An implementation whose
   * resources survive a reload must save them too, or a change made after the
   * reload would leave the containers out of date. They are removed by `clear`
   * only: `delete` keeps them, as a resource is deleted to be fetched again.
   */
  addSubscriptions?(subscriptions: CacheSubscription[]): Promise<void>;

  /** Ids of the containers saved for a resource. */
  getSubscribers?(
    kind: CacheSubscriptionKind,
    resourceId: string,
  ): Promise<string[]>;
}
