import { isUrlOrRelativePath } from '../../helpers.ts';
import type { Resource } from '../shared/types.ts';
import type { CacheManagerInterface } from './CacheManager.ts';

const DB_NAME = 'CacheManagerDB';
/**
 * Version 1 stored the resources flat, with '@id' renamed to 'id', which
 * overwrote a resource property named 'id'. Resources are now stored as
 * { id, resource } records, so the content of version 1 is dropped.
 */
const DB_VERSION = 2;
const RESOURCES_STORE = 'resources';
const URL_TO_ID_STORE = 'urlToId';
/** Index of the URL → @id mappings, to delete every mapping of an @id. */
const ID_INDEX = 'id';

/** Record of the `resources` store: the @id is the key, the resource is kept untouched. */
interface StoredResource {
  id: string;
  resource?: Resource;
}

/** Record of the `urlToId` store. */
interface StoredUrlMapping {
  url: string;
  id: string;
}

/** Returned by `deepUnwrap` for a value IndexedDB cannot clone. */
const UNCLONEABLE = Symbol('uncloneable');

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

/**
 * A centralized cache manager for JSON-LD resources, backed by IndexedDB.
 *
 * Handles the decoupling between the fetch URL and the resource's internal @id.
 * Stores and retrieves resources either by their URL or @id using browser IndexedDB.
 */
export class IndexedDBCacheManager implements CacheManagerInterface {
  private dbPromise: Promise<IDBDatabase>;

  constructor() {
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
   * Opens (or creates) the IndexedDB database and object stores.
   */
  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        // Records of the previous version cannot be read with the new shape,
        // dropping them is cheaper than migrating them.
        for (const storeName of [RESOURCES_STORE, URL_TO_ID_STORE]) {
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
      };

      request.onsuccess = () => {
        const db = request.result;
        // Let a newer version of the library upgrade the database
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => {
        reject(request.error);
      };
    });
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
  private async getRecord(id: string): Promise<StoredResource | undefined> {
    const db = await this.dbPromise;
    const tx = db.transaction(RESOURCES_STORE, 'readonly');
    return (await this.request(tx.objectStore(RESOURCES_STORE).get(id))) as
      | StoredResource
      | undefined;
  }

  // --- CACHE MANAGER API -------------------------------------------------

  /**
   * Retrieves a cached resource based on its URL.
   *
   * @param url - The URL the resource was fetched from.
   * @returns A Promise that resolves to the Resource, or undefined if not found.
   */
  async getByUrl(url: string): Promise<Resource | undefined> {
    const id = await this.getIdByUrl(url);
    if (!id) return undefined;
    return this.toResource(await this.getRecord(id));
  }

  /**
   * Retrieves a cached resource based on its @id.
   *
   * @param id - The @id of the resource (URI, URN, or UUID).
   * @returns A Promise that resolves to the Resource, or undefined if not found.
   */
  async getById(id: string): Promise<Resource | undefined> {
    return this.toResource(await this.getRecord(id));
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
    const record = await this.getRecord(ref);
    if (record) return this.toResource(record);

    const id = await this.getIdByUrl(ref);
    if (!id) return undefined;
    return this.toResource(await this.getRecord(id));
  }

  /**
   * Returns the number of resources currently stored in IndexedDB.
   *
   * @returns A Promise that resolves to the count of cached resources.
   */
  async length(): Promise<number> {
    const db = await this.dbPromise;
    const tx = db.transaction(RESOURCES_STORE, 'readonly');
    return this.request(tx.objectStore(RESOURCES_STORE).count());
  }

  /**
   * Stores a JSON-LD resource in the cache and creates a mapping
   * from the given URL to the resource's @id.
   *
   * @param url - The URL from which the resource was fetched.
   * @param resource - The JSON-LD resource to store. Must contain a valid `@id`.
   */
  async set(url: string, resource: Resource): Promise<void> {
    const id = resource?.['@id'];
    if (!id) {
      console.warn('[CacheManager] Resource has no @id', resource);
      return;
    }

    const stored = this.toStored(id, await resource);
    const db = await this.dbPromise;
    const tx = db.transaction([RESOURCES_STORE, URL_TO_ID_STORE], 'readwrite');
    const done = this.transactionDone(tx);
    try {
      tx.objectStore(RESOURCES_STORE).put(stored);

      // Put the URL → @id mapping
      const mapping: StoredUrlMapping = { url, id };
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
    await this.set(url, emptyResource);
  }

  /**
   * Checks if a resource exists in the cache by @id or fetch URL.
   *
   * @param urlOrId - The @id or URL of the resource.
   * @returns A Promise that resolves to true if the resource exists, false otherwise.
   */
  async has(urlOrId: string): Promise<boolean> {
    if (await this.getRecord(urlOrId)) return true;

    const id = await this.getIdByUrl(urlOrId);
    if (!id) return false;
    return !!(await this.getRecord(id));
  }

  /**
   * Returns the @id associated with a given fetch URL.
   *
   * @param url - The original fetch URL.
   * @returns A Promise that resolves to the associated @id, or undefined if no mapping exists.
   */
  async getIdByUrl(url: string): Promise<string | undefined> {
    const db = await this.dbPromise;
    const tx = db.transaction(URL_TO_ID_STORE, 'readonly');
    const mapping = (await this.request(
      tx.objectStore(URL_TO_ID_STORE).get(url),
    )) as StoredUrlMapping | undefined;
    return mapping?.id;
  }

  /**
   * Clears the entire cache and all URL-to-ID mappings.
   */
  async clear(): Promise<void> {
    const db = await this.dbPromise;
    const tx = db.transaction([RESOURCES_STORE, URL_TO_ID_STORE], 'readwrite');
    const done = this.transactionDone(tx);
    tx.objectStore(RESOURCES_STORE).clear();
    tx.objectStore(URL_TO_ID_STORE).clear();
    await done;
  }

  /**
   * Removes a resource from the cache by @id or original fetch URL.
   * Both the resource record and every URL mapping of its @id will be removed.
   *
   * @param idOrUrl - The @id or URL of the resource to delete.
   * @returns A Promise that resolves to true if the resource was found and deleted, false otherwise.
   */
  async delete(idOrUrl: string): Promise<boolean> {
    const record = await this.getRecord(idOrUrl);
    const id = record ? idOrUrl : await this.getIdByUrl(idOrUrl);
    if (!id) return false;
    if (!record && !(await this.getRecord(id))) return false;

    const db = await this.dbPromise;
    const tx = db.transaction([RESOURCES_STORE, URL_TO_ID_STORE], 'readwrite');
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
  }
}
