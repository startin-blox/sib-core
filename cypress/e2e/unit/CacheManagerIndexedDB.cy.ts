import { IndexedDBCacheManager } from '../../../src/libs/store/cache/IndexedDb.ts';

type StoredRecord = { id: string; resource?: object; savedAt?: number };

/** Reads a record of the `resources` store, without going through the manager. */
const readRecord = (databaseName: string, id: string) =>
  new Promise<StoredRecord>((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onsuccess = () => {
      const db = request.result;
      const get = db
        .transaction('resources', 'readonly')
        .objectStore('resources')
        .get(id);
      get.onsuccess = () => {
        db.close();
        resolve(get.result);
      };
      get.onerror = () => {
        db.close();
        reject(get.error);
      };
    };
    request.onerror = () => reject(request.error);
  });

/** Writes a record of the `resources` store, without going through the manager. */
const writeRecord = (databaseName: string, record: StoredRecord) =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('resources', 'readwrite');
      tx.objectStore('resources').put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
    request.onerror = () => reject(request.error);
  });

/** Runs `run` with the given `indexedDB`, and restores the real one after. */
const withIndexedDB = async (
  replacement: unknown,
  run: () => Promise<void>,
) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    value: replacement,
    configurable: true,
    writable: true,
  });
  try {
    await run();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor);
    // The real `indexedDB` was inherited: drop the stub set on the global
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
};

/** Collects the warnings logged while the returned callback is not restored. */
const captureWarnings = () => {
  const warnings: any[][] = [];
  const original = console.warn;
  console.warn = (...args: any[]) => {
    warnings.push(args);
  };
  const restore = () => {
    console.warn = original;
  };
  return { warnings, restore };
};

/** Makes every write fail, like a full disk does, until the callback is called. */
const failWrites = () => {
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function put() {
    throw new DOMException(
      'The quota has been exceeded.',
      'QuotaExceededError',
    );
  };
  return () => {
    IDBObjectStore.prototype.put = original;
  };
};

/** Makes every transaction which writes abort, until the callback is called. */
const abortWrites = () => {
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function put(value: any) {
    const request = original.call(this, value);
    this.transaction.abort();
    return request;
  };
  return () => {
    IDBObjectStore.prototype.put = original;
  };
};

describe('IndexedDBCacheManager', () => {
  let cache: IndexedDBCacheManager = new IndexedDBCacheManager();

  beforeEach(async () => {
    // Clear existing IndexedDB stores before each test
    await cache.clear();
  });

  it('should store and retrieve a resource by ID and URL', async () => {
    const resource = { '@id': 'urn:test-id', name: 'Test Resource' };
    await cache.set('http://example.com/resource', resource as any);

    const byId = await cache.getById('urn:test-id');
    const byUrl = await cache.getByUrl('http://example.com/resource');

    expect(byId).to.deep.equal(resource);
    expect(byUrl).to.deep.equal(resource);
  });

  it('should map URL to ID correctly', async () => {
    const resource: any = { '@id': 'urn:test-id', name: 'Test Resource' };
    await cache.set('http://example.com/resource', resource);

    const id = await cache.getIdByUrl('http://example.com/resource');
    expect(id).to.equal('urn:test-id');
  });

  it('should link URL with ID using linkUrlWithId()', async () => {
    await cache.linkUrlWithId('/relative/path', {
      '@id': 'urn:test-id',
    } as any);

    const has = await cache.has('/relative/path');
    expect(has).to.equal(true);

    const id = await cache.getIdByUrl('/relative/path');
    expect(id).to.equal('urn:test-id');

    const resource = await cache.getById('urn:test-id');
    expect(resource).to.exist;
  });

  it('should delete resources correctly', async () => {
    const resource: any = { '@id': 'urn:test-id', name: 'Test Resource' };
    await cache.set('http://example.com/resource', resource);

    const deleted = await cache.delete('urn:test-id');
    expect(deleted).to.equal(true);

    const byId = await cache.getById('urn:test-id');
    expect(byId).to.be.undefined;

    const byUrl = await cache.getByUrl('http://example.com/resource');
    expect(byUrl).to.be.undefined;
  });

  it('should clear the cache', async () => {
    const resource: any = { '@id': 'urn:test-id', name: 'Test Resource' };
    await cache.set('http://example.com/resource', resource);

    await cache.clear();

    const count = await cache.length();
    expect(count).to.equal(0);
  });

  it('should report existence correctly via has()', async () => {
    const r = { '@id': 'urn:has', foo: true };
    await cache.set('/has', r as any);
    expect(await cache.has('urn:has')).to.be.true;
    expect(await cache.has('/has')).to.be.true;
    expect(await cache.has('nope')).to.be.false;
  });

  it('should keep correct length under mixed operations', async () => {
    await cache.clear();
    expect(await cache.length()).to.equal(0);

    await cache.set('/1', { '@id': 'u1' } as any);
    expect(await cache.length()).to.equal(1);

    await cache.set('/2', { '@id': 'u2' } as any);
    expect(await cache.length()).to.equal(2);

    await cache.delete('u2');
    expect(await cache.length()).to.equal(1);

    await cache.clear();
    expect(await cache.length()).to.equal(0);
  });

  it('should persist data after re-constructing manager', async () => {
    const r = { '@id': 'urn:persist', foo: 'bar' };
    await cache.set('/persist', r as any);

    // create new instance, should see the same DB
    cache = new IndexedDBCacheManager();
    expect(await cache.getById('urn:persist')).to.deep.equal(r);
  });

  it('should report a value which cannot be cloned', async () => {
    const warnings: any[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: any[]) => {
      warnings.push(args);
    };

    try {
      await cache.set('/uncloneable', {
        '@id': 'urn:uncloneable',
        name: 'Stored',
        notCloneable: () => undefined,
      } as any);
    } finally {
      console.warn = originalWarn;
    }

    expect(warnings).to.have.length(1);
    expect(await cache.getById('urn:uncloneable')).to.deep.equal({
      '@id': 'urn:uncloneable',
      name: 'Stored',
    });
  });

  it('should drop the content of the previous database version', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('CacheManagerDB');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () =>
        reject(new Error('CacheManagerDB deletion blocked'));
    });

    // Recreate the database as version 1 used to write it
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('CacheManagerDB', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('resources', { keyPath: 'id' });
        db.createObjectStore('urlToId', { keyPath: 'url' });
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['resources', 'urlToId'], 'readwrite');
        tx.objectStore('resources').put({ id: 'urn:legacy', name: 'Legacy' });
        tx.objectStore('urlToId').put({ url: '/legacy', id: 'urn:legacy' });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });

    cache = new IndexedDBCacheManager();

    expect(await cache.getById('urn:legacy')).to.be.undefined;
    expect(await cache.getIdByUrl('/legacy')).to.be.undefined;
    expect(await cache.getByUrl('/legacy')).to.be.undefined;

    await cache.set('/fresh', { '@id': 'urn:fresh' } as any);
    expect(await cache.getById('urn:fresh')).to.deep.equal({
      '@id': 'urn:fresh',
    });
  });

  it('should use the default database and never expire without options', async () => {
    const cache = new IndexedDBCacheManager();
    await cache.set('/defaults', { '@id': 'urn:defaults' } as any);

    // A manager given the default name reads the same content
    const explicit = new IndexedDBCacheManager({
      databaseName: 'CacheManagerDB',
    });
    expect(await explicit.getById('urn:defaults')).to.deep.equal({
      '@id': 'urn:defaults',
    });

    // Even a month old, an entry of a cache without maximum age stays fresh
    await writeRecord('CacheManagerDB', {
      id: 'urn:defaults',
      resource: { '@id': 'urn:defaults' },
      savedAt: Date.now() - 30 * 24 * 60 * 60 * 1000,
    });
    expect(await explicit.getStatus('urn:defaults')).to.equal('fresh');

    await explicit.clear();
  });

  it('should isolate the resources of each database name', async () => {
    const alice = new IndexedDBCacheManager({
      databaseName: 'namespace-alice',
    });
    const bob = new IndexedDBCacheManager({ databaseName: 'namespace-bob' });
    await alice.clear();
    await bob.clear();

    await alice.set('/private', {
      '@id': 'urn:private',
      name: 'Alice',
    } as any);

    expect(await alice.get('/private')).to.deep.equal({
      '@id': 'urn:private',
      name: 'Alice',
    });
    // The next user of the browser must not see the data of the previous one
    expect(await bob.get('/private')).to.be.undefined;
    expect(await bob.get('urn:private')).to.be.undefined;
    expect(await bob.length()).to.equal(0);
  });

  it('should record when each resource was saved', async () => {
    const cache = new IndexedDBCacheManager({ databaseName: 'saved-at-db' });
    await cache.clear();

    const before = Date.now();
    await cache.set('/saved', { '@id': 'urn:saved' } as any);
    const after = Date.now();

    const record = await readRecord('saved-at-db', 'urn:saved');
    expect(record.savedAt).to.be.a('number');
    expect(record.savedAt).to.be.at.least(before);
    expect(record.savedAt).to.be.at.most(after);
  });

  it('should tell fresh, stale and missing resources apart', async () => {
    const name = 'status-db';
    const cache = new IndexedDBCacheManager({
      databaseName: name,
      maxAge: 60000,
    });
    await cache.clear();

    expect(await cache.getStatus('/missing')).to.equal('missing');

    await cache.set('/resource', { '@id': 'urn:status' } as any);
    expect(await cache.getStatus('/resource')).to.equal('fresh');
    expect(await cache.getStatus('urn:status')).to.equal('fresh');

    // A resource saved before the maximum age
    const old = { '@id': 'urn:old' };
    await writeRecord(name, {
      id: 'urn:old',
      resource: old,
      savedAt: Date.now() - 120000,
    });

    expect(await cache.getStatus('urn:old')).to.equal('stale');
    // A stale resource is still in the cache
    expect(await cache.has('urn:old')).to.be.true;
    expect(await cache.getById('urn:old')).to.deep.equal(old);
  });

  it('should clear the namespace on logout', async () => {
    const name = 'logout-db';
    const cache = new IndexedDBCacheManager({ databaseName: name });
    await cache.clear();
    await cache.set('/private', {
      '@id': 'urn:private',
      name: 'Alice',
    } as any);
    expect(await cache.length()).to.equal(1);

    await cache.clearOnLogout();

    // Nothing of the previous user stays in the browser
    const databases = (await indexedDB.databases()).map(
      database => database.name,
    );
    expect(databases).to.not.include(name);

    expect(await cache.length()).to.equal(0);
    expect(await cache.get('urn:private')).to.be.undefined;
    expect(await cache.get('/private')).to.be.undefined;
    expect(await cache.getStatus('urn:private')).to.equal('missing');

    // The next user of the same namespace does not see the data either
    const nextUser = new IndexedDBCacheManager({ databaseName: name });
    expect(await nextUser.get('urn:private')).to.be.undefined;

    // The manager stays usable
    await cache.set('/after', { '@id': 'urn:after' } as any);
    expect(await cache.getById('urn:after')).to.deep.equal({
      '@id': 'urn:after',
    });
  });

  it('should fall back to memory with one warning when IndexedDB is unavailable', async () => {
    const { warnings, restore } = captureWarnings();
    try {
      await withIndexedDB(undefined, async () => {
        const cache = new IndexedDBCacheManager({
          databaseName: 'unavailable-db',
        });

        await cache.set('/a', { '@id': 'urn:a', name: 'A' } as any);
        expect(await cache.get('/a')).to.deep.equal({
          '@id': 'urn:a',
          name: 'A',
        });
        expect(await cache.getById('urn:a')).to.deep.equal({
          '@id': 'urn:a',
          name: 'A',
        });
        expect(await cache.length()).to.equal(1);
        expect(await cache.getStatus('/a')).to.equal('fresh');

        await cache.clear();
        expect(await cache.length()).to.equal(0);
      });
    } finally {
      restore();
    }

    expect(warnings).to.have.length(1);
  });

  it('should fall back to memory with one warning when the database refuses to open', async () => {
    // Private browsing or a full disk: `open` fails with an error event
    const refusing = {
      open: () => {
        const request: any = {};
        setTimeout(() => request.onerror?.(), 0);
        return request;
      },
    };

    const { warnings, restore } = captureWarnings();
    try {
      await withIndexedDB(refusing, async () => {
        const cache = new IndexedDBCacheManager({
          databaseName: 'refused-db',
        });

        await cache.set('/a', { '@id': 'urn:a' } as any);
        expect(await cache.get('urn:a')).to.deep.equal({ '@id': 'urn:a' });
        expect(await cache.getStatus('urn:a')).to.equal('fresh');
      });
    } finally {
      restore();
    }

    expect(warnings).to.have.length(1);
  });

  it('should open the database again when another tab deleted it', async () => {
    const name = 'deleted-db';
    const cache = new IndexedDBCacheManager({ databaseName: name });
    await cache.clear();
    await cache.set('/a', { '@id': 'urn:a' } as any);
    expect(await cache.get('urn:a')).to.deep.equal({ '@id': 'urn:a' });

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () =>
        reject(new Error('the cache blocked the deletion'));
    });

    // The connection was closed by the version change: it must not throw
    expect(await cache.get('urn:a')).to.be.undefined;
    await cache.set('/b', { '@id': 'urn:b' } as any);
    expect(await cache.getById('urn:b')).to.deep.equal({ '@id': 'urn:b' });
  });

  it('should fall back to memory when another tab made the database newer', async () => {
    const name = 'newer-version-db';
    const cache = new IndexedDBCacheManager({ databaseName: name });
    await cache.clear();
    await cache.set('/a', { '@id': 'urn:a' } as any);

    const version = await new Promise<number>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => {
        const db = request.result;
        const currentVersion = db.version;
        db.close();
        resolve(currentVersion);
      };
      request.onerror = () => reject(request.error);
    });

    // Another tab upgrades the database: this one must not block it
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, version + 1);
      request.onupgradeneeded = () => undefined; // the stores are kept
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () =>
        reject(new Error('the cache blocked the upgrade'));
    });

    const { warnings, restore } = captureWarnings();
    try {
      // This tab cannot open its version anymore: it keeps working in memory
      expect(await cache.get('urn:a')).to.be.undefined;
      await cache.set('/b', { '@id': 'urn:b' } as any);
      expect(await cache.getById('urn:b')).to.deep.equal({ '@id': 'urn:b' });
    } finally {
      restore();
    }

    expect(warnings).to.have.length(1);
  });

  describe('when a write fails', () => {
    const name = 'write-fails-db';
    const newCache = () => new IndexedDBCacheManager({ databaseName: name });

    beforeEach(async () => {
      await newCache().clear();
    });

    it('should warn once and keep the resource in memory', async () => {
      const cache = newCache();
      const { warnings, restore } = captureWarnings();
      const restoreWrites = failWrites();

      try {
        await cache.set('/a', { '@id': 'urn:a', name: 'A' } as any);
        await cache.set('/b', { '@id': 'urn:b', name: 'B' } as any);
      } finally {
        restoreWrites();
        restore();
      }

      expect(warnings).to.have.length(1);

      // The resources are not in the database, but they must stay usable
      const resource = { '@id': 'urn:a', name: 'A' };
      expect(await cache.get('/a')).to.deep.equal(resource);
      expect(await cache.get('urn:a')).to.deep.equal(resource);
      expect(await cache.getById('urn:a')).to.deep.equal(resource);
      expect(await cache.getByUrl('/a')).to.deep.equal(resource);
      expect(await cache.getIdByUrl('/a')).to.equal('urn:a');
      expect(await cache.has('/a')).to.be.true;
      expect(await cache.has('urn:a')).to.be.true;
      expect(await cache.getStatus('/a')).to.equal('fresh');
      expect(await cache.getStatus('urn:a')).to.equal('fresh');
      expect(await cache.length()).to.equal(2);

      expect(await readRecord(name, 'urn:a')).to.be.undefined;
    });

    it('should keep the resource in memory when the transaction aborts', async () => {
      const cache = newCache();
      const { warnings, restore } = captureWarnings();
      const restoreWrites = abortWrites();

      try {
        await cache.set('/a', { '@id': 'urn:a', name: 'A' } as any);
      } finally {
        restoreWrites();
        restore();
      }

      expect(warnings).to.have.length(1);
      expect(await cache.get('/a')).to.deep.equal({
        '@id': 'urn:a',
        name: 'A',
      });
      expect(await readRecord(name, 'urn:a')).to.be.undefined;
    });

    it('should replace the copy which is still in the database', async () => {
      const cache = newCache();
      await cache.set('/a', { '@id': 'urn:a', name: 'old' } as any);

      const { warnings, restore } = captureWarnings();
      const restoreWrites = failWrites();
      try {
        await cache.set('/a', { '@id': 'urn:a', name: 'new' } as any);
      } finally {
        restoreWrites();
        restore();
      }

      expect(warnings).to.have.length(1);
      const resource = { '@id': 'urn:a', name: 'new' };
      expect(await cache.get('/a')).to.deep.equal(resource);
      expect(await cache.getById('urn:a')).to.deep.equal(resource);
      expect(await cache.getByUrl('/a')).to.deep.equal(resource);
      expect(await cache.has('/a')).to.be.true;
      expect(await cache.getStatus('/a')).to.equal('fresh');
      // The older copy is counted once
      expect(await cache.length()).to.equal(1);

      const record = await readRecord(name, 'urn:a');
      expect(record.resource).to.deep.equal({ '@id': 'urn:a', name: 'old' });
    });

    it('should delete and clear the resource kept in memory', async () => {
      const cache = newCache();
      await cache.set('/a', { '@id': 'urn:a', name: 'old' } as any);

      const { warnings, restore } = captureWarnings();
      const restoreWrites = failWrites();
      try {
        await cache.set('/a', { '@id': 'urn:a', name: 'new' } as any);
        await cache.set('/b', { '@id': 'urn:b', name: 'B' } as any);
      } finally {
        restoreWrites();
        restore();
      }
      expect(warnings).to.have.length(1);

      // The copy of the database goes with the one kept in memory
      expect(await cache.delete('/a')).to.be.true;
      expect(await cache.get('/a')).to.be.undefined;
      expect(await cache.get('urn:a')).to.be.undefined;
      expect(await cache.getById('urn:a')).to.be.undefined;
      expect(await cache.has('/a')).to.be.false;
      expect(await cache.getStatus('/a')).to.equal('missing');
      expect(await readRecord(name, 'urn:a')).to.be.undefined;
      expect(await cache.delete('urn:a')).to.be.false;

      await cache.clear();
      expect(await cache.get('/b')).to.be.undefined;
      expect(await cache.has('urn:b')).to.be.false;
      expect(await cache.length()).to.equal(0);
    });

    it('should write the resource again when the database accepts writes', async () => {
      const cache = newCache();
      const { warnings, restore } = captureWarnings();
      const restoreWrites = failWrites();
      try {
        await cache.set('/a', { '@id': 'urn:a', name: 'first' } as any);
      } finally {
        restoreWrites();
        restore();
      }
      expect(warnings).to.have.length(1);

      await cache.set('/a', { '@id': 'urn:a', name: 'second' } as any);

      // Nothing stays in memory: the database holds the resource again
      const record = await readRecord(name, 'urn:a');
      expect(record.resource).to.deep.equal({ '@id': 'urn:a', name: 'second' });
      expect(await newCache().get('/a')).to.deep.equal({
        '@id': 'urn:a',
        name: 'second',
      });
    });
  });

  it('should keep the time of the older data when partial data is merged', async () => {
    const name = 'partial-db';
    const cache = new IndexedDBCacheManager({
      databaseName: name,
      maxAge: 60000,
    });
    await cache.clear();

    const savedAt = Date.now() - 120000;
    await writeRecord(name, {
      id: '/u/1/',
      resource: { '@id': '/u/1/', name: 'Old name', nick: 'old-nick' },
      savedAt,
    });
    expect(await cache.getStatus('/u/1/')).to.equal('stale');

    // Partial data merged into the cached resource: it must not become fresh
    await cache.set(
      '/u/1/',
      { '@id': '/u/1/', name: 'Old name', nick: 'new-nick' } as any,
      { partial: true },
    );

    expect((await readRecord(name, '/u/1/')).savedAt).to.equal(savedAt);
    expect(await cache.getStatus('/u/1/')).to.equal('stale');
    expect(await cache.get('/u/1/')).to.deep.equal({
      '@id': '/u/1/',
      name: 'Old name',
      nick: 'new-nick',
    });

    // Only a complete fetch of the resource makes it fresh again
    await cache.set('/u/1/', { '@id': '/u/1/', name: 'New name' } as any);

    expect((await readRecord(name, '/u/1/')).savedAt).to.be.above(savedAt);
    expect(await cache.getStatus('/u/1/')).to.equal('fresh');
  });

  it('should keep the time of the older data when the write of partial data fails', async () => {
    const name = 'partial-fails-db';
    const cache = new IndexedDBCacheManager({
      databaseName: name,
      maxAge: 60000,
    });
    await cache.clear();

    const savedAt = Date.now() - 120000;
    await writeRecord(name, {
      id: '/u/1/',
      resource: { '@id': '/u/1/', name: 'Old name' },
      savedAt,
    });
    expect(await cache.getStatus('/u/1/')).to.equal('stale');

    const { warnings, restore } = captureWarnings();
    const restoreWrites = failWrites();
    try {
      await cache.set(
        '/u/1/',
        { '@id': '/u/1/', name: 'Old name', nick: 'nick' } as any,
        { partial: true },
      );
    } finally {
      restoreWrites();
      restore();
    }

    expect(warnings).to.have.length(1);
    // The copy kept in memory must not be fresher than the data it completes
    expect(await cache.getStatus('/u/1/')).to.equal('stale');
    expect(await cache.get('/u/1/')).to.deep.equal({
      '@id': '/u/1/',
      name: 'Old name',
      nick: 'nick',
    });
  });

  it('keeps the links of a resource until the cache is cleared', async () => {
    const databaseName = 'subscriptions-db';
    const newCache = () => new IndexedDBCacheManager({ databaseName });
    const cache = newCache();
    await cache.clear();
    const link = {
      kind: 'container' as const,
      resourceId: 'item',
      subscriberId: 'list',
    };
    await cache.addSubscriptions([
      link,
      link,
      { ...link, subscriberId: 'other-list' },
      { ...link, kind: 'virtualContainer', subscriberId: 'virtual' },
      // Its id starts like the one of the item: its links are not the item's
      { ...link, resourceId: 'item-2', subscriberId: 'unrelated' },
    ]);
    // The resource is deleted to be fetched again: its links stay
    await cache.set('item', { '@id': 'item' } as any);
    await cache.delete('item');

    expect(await newCache().getSubscribers('container', 'item')).to.deep.equal([
      'list',
      'other-list',
    ]);
    expect(
      await newCache().getSubscribers('virtualContainer', 'item'),
    ).to.deep.equal(['virtual']);

    await cache.clear();
    expect(await newCache().getSubscribers('container', 'item')).to.deep.equal(
      [],
    );
  });
});
