import { isUrlOrRelativePath } from '../../store-helpers.ts';
import type { Resource } from '../shared/types.ts';
import type {
  CacheEntryStatus,
  CacheManagerInterface,
  CacheSetOptions,
  CacheSubscription,
  CacheSubscriptionKind,
} from './CacheManager.ts';
import { InMemoryCacheManager } from './InMemory.ts';

const DB_NAME = 'CacheManagerDB';
/**
 * Version 1 stored the resources flat, with '@id' renamed to 'id', which
 * overwrote a resource property named 'id'. Version 2 stored them as
 * { id, resource } records. Version 3 adds the time each record was saved.
 * Version 4 adds the links between the resources and their containers.
 */
const DB_VERSION = 4;
const RESOURCES_STORE = 'resources';
const URL_TO_ID_STORE = 'urlToId';
const SUBSCRIPTIONS_STORE = 'subscriptions';
/** Index of the URL → @id mappings, to delete every mapping of an @id. */
const ID_INDEX = 'id';

/** Record of the `resources` store: the @id is the key, the resource is kept untouched. */
interface StoredResource {
  id: string;
  resource?: Resource;
  /** When the resource was saved, to tell a fresh record from a stale one. */
  savedAt?: number;
}

/** Record of the `urlToId` store. */
interface StoredUrlMapping {
  url: string;
  id: string;
}

/** Returned by `deepUnwrap` for a value IndexedDB cannot clone. */
const UNCLONEABLE = Symbol('uncloneable');

export interface IndexedDBCacheManagerOptions {
  /**
   * Name of the IndexedDB database, which isolates the cached resources.
   * An application with a login must use one name per user, or the next user
   * of the browser would read the data cached for the previous one.
   */
  databaseName?: string;

  /**
   * Maximum age in milliseconds of a cached resource: an older one is stale
   * and must be fetched again. Defaults to `Infinity`: nothing expires.
   */
  maxAge?: number;
}

function isPlainObject(value: object): boolean {
  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/** Path of a property, used to report the value which cannot be stored. */
function childPath(path: string, key: string | number): string {
  if (typeof key === 'number') return `${path}[${key}]`;
  return path ? `${path}.${key}` : key;
}

/** Thrown when a transaction is created on a connection another tab closed. */
function isClosedConnection(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'InvalidStateError';
}

/**
 * Records whose write in IndexedDB failed, kept in memory so that the
 * resources stay usable for this page: they replace the copy which is still
 * in the database, until they can be written again.
 */
class KeptRecords {
  private readonly records = new Map<string, StoredResource>();
  private readonly urls = new Map<string, string>();

  get size(): number {
    return this.records.size;
  }

  put(url: string, record: StoredResource): void {
    this.records.set(record.id, record);
    this.urls.set(url, record.id);
  }

  /** Record kept for an @id. */
  record(id: string): StoredResource | undefined {
    return this.records.get(id);
  }

  /** @id a fetch URL is mapped to. */
  url(url: string): string | undefined {
    return this.urls.get(url);
  }

  /** Record kept for an @id, or for the @id a fetch URL maps to. */
  find(ref: string): StoredResource | undefined {
    const record = this.records.get(ref);
    if (record) return record;
    const id = this.urls.get(ref);
    return id ? this.records.get(id) : undefined;
  }

  /** Every @id kept in memory. */
  ids(): IterableIterator<string> {
    return this.records.keys();
  }

  /** Removes the record of an @id and every URL mapping of it. */
  remove(id: string): boolean {
    const had = this.records.delete(id);
    for (const [url, mappedId] of this.urls) {
      if (mappedId === id) this.urls.delete(url);
    }
    return had;
  }

  /**
   * The resource was stored again: its record and the mapping which was
   * written go, the mappings the database does not know yet stay.
   */
  forget(id: string, url: string): void {
    this.records.delete(id);
    this.urls.delete(url);
  }

  clear(): void {
    this.records.clear();
    this.urls.clear();
  }
}

/**
 * A centralized cache manager for JSON-LD resources, backed by IndexedDB.
 *
 * Handles the decoupling between the fetch URL and the resource's internal @id.
 * Stores and retrieves resources either by their URL or @id using browser IndexedDB.
 */
export class IndexedDBCacheManager implements CacheManagerInterface {
  private readonly databaseName: string;
  private readonly maxAge: number;
  /** Used when IndexedDB cannot be used, so that the store keeps working. */
  private readonly memory = new InMemoryCacheManager();
  /** Used when a resource cannot be written, so that it is not lost. */
  private readonly kept = new KeptRecords();
  private dbPromise?: Promise<IDBDatabase | undefined>;
  private warned = false;
  private warnedWrite = false;

  constructor(options: IndexedDBCacheManagerOptions = {}) {
    this.databaseName = options.databaseName ?? DB_NAME;
    this.maxAge = options.maxAge ?? Number.POSITIVE_INFINITY;
    this.dbPromise = this.openDb();
  }

  // --- INTERNAL HELPERS --------------------------------------------------

  /**
   * Build the record stored for a resource: its @id is the key, the resource
   * itself is stored as is, so a property named `id` is not overwritten.
   */
  private toStored(id: string, resource: Resource): StoredResource {
    const unwrapped = this.deepUnwrap(resource, '');
    return {
      id,
      resource: unwrapped === UNCLONEABLE ? undefined : unwrapped,
      savedAt: Date.now(),
    };
  }

  /**
   * Recursively converts a value to data IndexedDB can store: arrays and plain
   * objects are copied, any other value is kept as is when it can be cloned.
   * A value which cannot be cloned is dropped and reported with `console.warn`
   * instead of being silently discarded.
   *
   * @param value - value to convert
   * @param path - path of the value in the resource, used to report it
   * @returns the storable value, or UNCLONEABLE when it cannot be stored
   */
  private deepUnwrap(value: any, path: string): any {
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'function' || typeof value === 'symbol')
        return this.uncloneable(path, value);
      return value;
    }

    if (Array.isArray(value)) {
      const items: any[] = [];
      for (const [index, item] of value.entries()) {
        const unwrapped = this.deepUnwrap(item, childPath(path, index));
        if (unwrapped !== UNCLONEABLE) items.push(unwrapped);
      }
      return items;
    }

    // Dates, Maps, DOM nodes, class instances... are cloneable or not as a whole.
    if (!isPlainObject(value))
      return this.isCloneable(value) ? value : this.uncloneable(path, value);

    let keys: (string | symbol)[];
    try {
      keys = Reflect.ownKeys(value);
    } catch (error) {
      return this.uncloneable(path, error);
    }

    const plain: any = {};
    for (const key of keys) {
      const keyPath = childPath(path, String(key));
      let property: any;
      try {
        property = value[key as keyof typeof value];
      } catch (error) {
        this.warnUncloneable(keyPath, error);
        continue;
      }
      const unwrapped = this.deepUnwrap(property, keyPath);
      if (unwrapped !== UNCLONEABLE) plain[key] = unwrapped;
    }

    return plain;
  }

  private uncloneable(path: string, value: any): typeof UNCLONEABLE {
    this.warnUncloneable(path, value);
    return UNCLONEABLE;
  }

  private warnUncloneable(path: string, value: any): void {
    console.warn(
      `[CacheManager] Value at "${path || '<resource>'}" cannot be stored in IndexedDB, it is dropped from the cache`,
      value,
    );
  }

  private isCloneable(value: any): boolean {
    try {
      structuredClone(value);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Convert a stored record back to the Resource it holds.
   */
  private toResource(record: StoredResource | undefined): Resource | undefined {
    return record?.resource;
  }

  /**
   * Resolves with an open database, or undefined when IndexedDB cannot be used.
   */
  private db(): Promise<IDBDatabase | undefined> {
    this.dbPromise ??= this.openDb();
    return this.dbPromise;
  }

  /**
   * Opens (or creates) the IndexedDB database and object stores.
   * Resolves with undefined when IndexedDB is unavailable or refuses to open:
   * the manager then falls back to memory, with a single warning.
   */
  private async openDb(): Promise<IDBDatabase | undefined> {
    try {
      if (typeof indexedDB === 'undefined')
        throw new Error('[CacheManager] IndexedDB is not available');

      return await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(this.databaseName, DB_VERSION);
        let refused = false;

        request.onupgradeneeded = () => {
          const db = request.result;
          // Records of the previous version cannot be read with the new shape,
          // dropping them is cheaper than migrating them.
          for (const storeName of [
            RESOURCES_STORE,
            URL_TO_ID_STORE,
            SUBSCRIPTIONS_STORE,
          ]) {
            if (db.objectStoreNames.contains(storeName))
              db.deleteObjectStore(storeName);
          }
          // Store JSON-LD resources under keyPath "id"
          db.createObjectStore(RESOURCES_STORE, { keyPath: 'id' });
          // Store URL-to-@id mappings under keyPath "url"
          const urlToId = db.createObjectStore(URL_TO_ID_STORE, {
            keyPath: 'url',
          });
          urlToId.createIndex(ID_INDEX, 'id', { unique: false });
          // One record per link: saving a link twice keeps a single one
          db.createObjectStore(SUBSCRIPTIONS_STORE, {
            keyPath: ['kind', 'resourceId', 'subscriberId'],
          });
        };

        request.onsuccess = () => {
          const db = request.result;
          if (refused) {
            db.close();
            return;
          }
          // Another tab upgrades or deletes the database: close the connection
          // so that it is not blocked, the next operation opens a new one.
          db.onversionchange = () => {
            db.close();
            this.dbPromise = undefined;
          };
          resolve(db);
        };
        request.onerror = () => {
          refused = true;
          reject(
            request.error ??
              new Error('[CacheManager] The database refused to open'),
          );
        };
        // Another tab keeps an older connection open and does not close it
        request.onblocked = () => {
          refused = true;
          reject(
            new Error('[CacheManager] The database is blocked by another tab'),
          );
        };
      });
    } catch (error) {
      this.warnUnavailable(error);
      return undefined;
    }
  }

  /**
   * Warns once that the resources are kept in memory, whatever the number of
   * operations which needed the database.
   */
  private warnUnavailable(error: unknown): void {
    if (this.warned) return;
    this.warned = true;
    console.warn(
      '[CacheManager] IndexedDB cannot be used, falling back to an in-memory cache',
      error,
    );
  }

  /**
   * Warns once that a resource cannot be saved, whatever the number of writes
   * which failed.
   */
  private warnWriteFailed(error: unknown): void {
    if (this.warnedWrite) return;
    this.warnedWrite = true;
    console.warn(
      '[CacheManager] A resource cannot be saved in IndexedDB, it is kept in memory for this page',
      error,
    );
  }

  /**
   * Runs an operation on the database. Falls back to memory when IndexedDB
   * cannot be used, and runs the operation again on a new connection when
   * another tab closed ours with a version change.
   */
  private async withDb<T>(
    operation: (db: IDBDatabase) => Promise<T>,
    fallback: () => Promise<T>,
  ): Promise<T> {
    let db = await this.db();
    if (!db) return fallback();
    try {
      return await operation(db);
    } catch (error) {
      if (!isClosedConnection(error)) throw error;
      // The connection was closed by a version change of another tab: nothing
      // was written, run the operation again on a new connection.
      this.dbPromise = undefined;
      db = await this.db();
      if (!db) return fallback();
      return operation(db);
    }
  }

  /**
   * Resolves with the result of an IndexedDB request.
   */
  private request<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  /**
   * Resolves when the given transaction is committed.
   */
  private transactionDone(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () =>
        reject(tx.error ?? new Error('[CacheManager] Transaction aborted'));
    });
  }

  /**
   * Reads the record stored for an @id.
   */
  private async getRecord(
    db: IDBDatabase,
    id: string,
  ): Promise<StoredResource | undefined> {
    const tx = db.transaction(RESOURCES_STORE, 'readonly');
    return (await this.request(tx.objectStore(RESOURCES_STORE).get(id))) as
      | StoredResource
      | undefined;
  }

  /**
   * Reads the @id a fetch URL is mapped to.
   */
  private async getId(
    db: IDBDatabase,
    url: string,
  ): Promise<string | undefined> {
    const tx = db.transaction(URL_TO_ID_STORE, 'readonly');
    const mapping = (await this.request(
      tx.objectStore(URL_TO_ID_STORE).get(url),
    )) as StoredUrlMapping | undefined;
    return mapping?.id;
  }

  /**
   * Reads the record stored for an @id, or for the @id a fetch URL maps to.
   * A record kept in memory replaces the copy which is still in the database.
   */
  private async findRecord(
    db: IDBDatabase,
    ref: string,
  ): Promise<StoredResource | undefined> {
    const kept = this.kept.find(ref);
    if (kept) return kept;

    const record = await this.getRecord(db, ref);
    if (record) return record;

    const id = this.kept.url(ref) ?? (await this.getId(db, ref));
    if (!id) return undefined;
    return this.kept.record(id) ?? (await this.getRecord(db, id));
  }

  /** A record older than the maximum age must not be served anymore. */
  private statusOf(record: StoredResource): CacheEntryStatus {
    if (!Number.isFinite(this.maxAge)) return 'fresh';
    // Without a save time, the record cannot be trusted to be recent enough
    if (typeof record.savedAt !== 'number') return 'stale';
    return Date.now() - record.savedAt > this.maxAge ? 'stale' : 'fresh';
  }

  // --- CACHE MANAGER API -------------------------------------------------

  /**
   * Retrieves a cached resource based on its URL.
   *
   * @param url - The URL the resource was fetched from.
   * @returns A Promise that resolves to the Resource, or undefined if not found.
   */
  async getByUrl(url: string): Promise<Resource | undefined> {
    return this.withDb(
      async db => {
        const id = this.kept.url(url) ?? (await this.getId(db, url));
        if (!id) return undefined;
        return this.toResource(
          this.kept.record(id) ?? (await this.getRecord(db, id)),
        );
      },
      () => this.memory.getByUrl(url),
    );
  }

  /**
   * Retrieves a cached resource based on its @id.
   *
   * @param id - The @id of the resource (URI, URN, or UUID).
   * @returns A Promise that resolves to the Resource, or undefined if not found.
   */
  async getById(id: string): Promise<Resource | undefined> {
    return this.withDb(
      async db =>
        this.toResource(this.kept.record(id) ?? (await this.getRecord(db, id))),
      () => this.memory.getById(id),
    );
  }

  /**
   * Retrieves a resource from the cache by either its @id or original fetch URL.
   * If the input is an @id, returns the resource directly.
   * If it's a URL, resolves the associated @id and returns the corresponding resource.
   *
   * @param ref - A resource @id or its original fetch URL.
   * @returns A Promise that resolves to the Resource, or undefined if not found.
   */
  async get(ref: string): Promise<Resource | undefined> {
    return this.withDb(
      async db => this.toResource(await this.findRecord(db, ref)),
      () => this.memory.get(ref),
    );
  }

  /**
   * Returns the number of resources currently stored in IndexedDB.
   *
   * @returns A Promise that resolves to the count of cached resources.
   */
  async length(): Promise<number> {
    return this.withDb(
      async db => {
        const tx = db.transaction(RESOURCES_STORE, 'readonly');
        const store = tx.objectStore(RESOURCES_STORE);
        if (this.kept.size === 0) return this.request(store.count());

        // A record kept in memory replaces the copy of the database: count it once
        const keys = await this.request(store.getAllKeys());
        const ids = new Set(keys.map(String));
        for (const id of this.kept.ids()) ids.add(id);
        return ids.size;
      },
      () => this.memory.length(),
    );
  }

  /**
   * Stores a JSON-LD resource in the cache and creates a mapping
   * from the given URL to the resource's @id.
   *
   * @param url - The URL from which the resource was fetched.
   * @param resource - The JSON-LD resource to store. Must contain a valid `@id`.
   * @param options - `partial` when the resource is data merged into the
   * cached one: the time of the older data is kept.
   */
  async set(
    url: string,
    resource: Resource,
    options?: CacheSetOptions,
  ): Promise<void> {
    const id = resource?.['@id'];
    if (!id) {
      console.warn('[CacheManager] Resource has no @id', resource);
      return;
    }

    const resolved = await resource;
    const stored = this.toStored(id, resolved);
    // The copy kept in memory is the newer one: partial data must not make it
    // fresh again either.
    const kept = this.kept.record(id);
    const keepAge = options?.partial === true;
    if (keepAge && kept) stored.savedAt = kept.savedAt;

    try {
      await this.withDb(
        async db => {
          await this.writeRecord(db, url, stored, keepAge && !kept);
          // The database holds the resource now: nothing stays in memory for it
          this.kept.forget(id, url);
        },
        async () => {
          this.kept.forget(id, url);
          await this.memory.set(url, resolved);
        },
      );
    } catch (error) {
      // The resource is downloaded but cannot be saved (full disk...): warn
      // once and keep it in memory for this page instead of losing it.
      this.warnWriteFailed(error);
      this.kept.put(url, { id, resource: resolved, savedAt: stored.savedAt });
    }
  }

  /**
   * Writes a record and the mapping from its fetch URL to its @id.
   * When `keepAge` is set, the record is partial data merged into the cached
   * one: the time the older data was saved is kept, so that a resource which
   * is only referenced by a list does not become fresh again.
   */
  private async writeRecord(
    db: IDBDatabase,
    url: string,
    stored: StoredResource,
    keepAge: boolean,
  ): Promise<void> {
    const tx = db.transaction([RESOURCES_STORE, URL_TO_ID_STORE], 'readwrite');
    const done = this.transactionDone(tx);
    try {
      const resources = tx.objectStore(RESOURCES_STORE);
      if (keepAge) {
        const previous = (await this.request(resources.get(stored.id))) as
          | StoredResource
          | undefined;
        if (previous) stored.savedAt = previous.savedAt;
      }

      resources.put(stored);

      // Put the URL → @id mapping
      const mapping: StoredUrlMapping = { url, id: stored.id };
      tx.objectStore(URL_TO_ID_STORE).put(mapping);
    } catch (error) {
      // Rejecting `done` must not surface as an unhandled rejection
      await done.catch(() => undefined);
      throw error;
    }
    await done;
  }

  /**
   * Links a data source URL or relative path to a given resource ID (`@id`).
   * Only establishes the mapping if the URL is valid and not already in cache.
   *
   * @param url - Data source (absolute or relative path).
   * @param emptyResource - The resource to associate with this URL. Must include a valid `@id`.
   */
  async linkUrlWithId(url: string, emptyResource: Resource): Promise<void> {
    if (!isUrlOrRelativePath(url)) return;
    const existingId = await this.getIdByUrl(url);
    if (existingId) return;
    // An empty resource is not a complete fetch of the resource: it must not
    // make an older copy fresh again.
    await this.set(url, emptyResource, { partial: true });
  }

  /**
   * Checks if a resource exists in the cache by @id or fetch URL.
   *
   * @param urlOrId - The @id or URL of the resource.
   * @returns A Promise that resolves to true if the resource exists, false otherwise.
   */
  async has(urlOrId: string): Promise<boolean> {
    return this.withDb(
      async db => !!(await this.findRecord(db, urlOrId)),
      () => this.memory.has(urlOrId),
    );
  }

  /**
   * Tells whether the entry stored for an @id or a fetch URL is fresh, stale
   * or missing. A stale entry is still stored, and still returned by `get`,
   * but it is older than the maximum age and must be fetched again.
   *
   * @param ref - The @id or URL of the resource.
   */
  async getStatus(ref: string): Promise<CacheEntryStatus> {
    return this.withDb(
      async db => {
        const record = await this.findRecord(db, ref);
        return record ? this.statusOf(record) : 'missing';
      },
      () => this.memory.getStatus(ref),
    );
  }

  /**
   * Returns the @id associated with a given fetch URL.
   *
   * @param url - The original fetch URL.
   * @returns A Promise that resolves to the associated @id, or undefined if no mapping exists.
   */
  async getIdByUrl(url: string): Promise<string | undefined> {
    return this.withDb(
      async db => this.kept.url(url) ?? (await this.getId(db, url)),
      () => this.memory.getIdByUrl(url),
    );
  }

  /**
   * Saves links between resources and containers. When IndexedDB cannot be
   * used, nothing is saved: the store keeps them in memory for the page.
   *
   * @param subscriptions - links to save
   */
  async addSubscriptions(subscriptions: CacheSubscription[]): Promise<void> {
    if (subscriptions.length === 0) return;
    try {
      await this.withDb(
        async db => {
          const tx = db.transaction(SUBSCRIPTIONS_STORE, 'readwrite');
          const done = this.transactionDone(tx);
          try {
            const store = tx.objectStore(SUBSCRIPTIONS_STORE);
            for (const subscription of subscriptions) store.put(subscription);
          } catch (error) {
            // Rejecting `done` must not surface as an unhandled rejection
            await done.catch(() => undefined);
            throw error;
          }
          await done;
        },
        async () => undefined,
      );
    } catch (error) {
      this.warnWriteFailed(error);
    }
  }

  /**
   * Returns the containers saved for a resource.
   *
   * @param kind - kind of link
   * @param resourceId - id of the resource which changes
   */
  async getSubscribers(
    kind: CacheSubscriptionKind,
    resourceId: string,
  ): Promise<string[]> {
    return this.withDb(
      async db => {
        const tx = db.transaction(SUBSCRIPTIONS_STORE, 'readonly');
        // An array sorts after any string: every subscriber is in this range
        const range = IDBKeyRange.bound(
          [kind, resourceId],
          [kind, resourceId, []],
        );
        const keys = await this.request(
          tx.objectStore(SUBSCRIPTIONS_STORE).getAllKeys(range),
        );
        return keys.map(key => (key as string[])[2]);
      },
      async () => [],
    );
  }

  /**
   * Clears the entire cache, all URL-to-ID mappings and all links.
   */
  async clear(): Promise<void> {
    this.kept.clear();
    return this.withDb(
      async db => {
        const tx = db.transaction(
          [RESOURCES_STORE, URL_TO_ID_STORE, SUBSCRIPTIONS_STORE],
          'readwrite',
        );
        const done = this.transactionDone(tx);
        tx.objectStore(RESOURCES_STORE).clear();
        tx.objectStore(URL_TO_ID_STORE).clear();
        tx.objectStore(SUBSCRIPTIONS_STORE).clear();
        await done;
      },
      () => this.memory.clear(),
    );
  }

  /**
   * Removes everything cached for this namespace, including the database
   * itself, and releases the connection: to be called when the user logs out,
   * so that nothing of their data stays in the browser. The manager stays
   * usable, it opens its database again on the next operation.
   */
  async clearOnLogout(): Promise<void> {
    await this.clear();

    const db = await this.db();
    if (!db) return;
    db.close();
    this.dbPromise = undefined;

    await new Promise<void>(resolve => {
      const request = indexedDB.deleteDatabase(this.databaseName);
      // Another tab may still hold the database open: its records are cleared
      // and this connection is not used anymore.
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    });
  }

  /**
   * Removes a resource from the cache by @id or original fetch URL.
   * Both the resource record and every URL mapping of its @id will be removed.
   *
   * @param idOrUrl - The @id or URL of the resource to delete.
   * @returns A Promise that resolves to true if the resource was found and deleted, false otherwise.
   */
  async delete(idOrUrl: string): Promise<boolean> {
    return this.withDb(
      async db => {
        const keptId = this.kept.find(idOrUrl)?.id ?? this.kept.url(idOrUrl);
        const record = await this.getRecord(db, idOrUrl);
        const id = keptId ?? (record ? idOrUrl : await this.getId(db, idOrUrl));
        if (!id) return false;

        // The copy kept in memory goes with the one of the database
        const kept = this.kept.remove(id);
        const stored = record ?? (await this.getRecord(db, id));
        if (!stored && !kept) return false;
        if (!stored) return true;

        const tx = db.transaction(
          [RESOURCES_STORE, URL_TO_ID_STORE],
          'readwrite',
        );
        const done = this.transactionDone(tx);
        const urlToIdStore = tx.objectStore(URL_TO_ID_STORE);

        // Every URL mapping of the @id must go, or linkUrlWithId would never
        // cache the URL again.
        const urls = await this.request(
          urlToIdStore.index(ID_INDEX).getAllKeys(id),
        );
        tx.objectStore(RESOURCES_STORE).delete(id);
        for (const url of urls) urlToIdStore.delete(url);

        await done;
        return true;
      },
      () => this.memory.delete(idOrUrl),
    );
  }
}
