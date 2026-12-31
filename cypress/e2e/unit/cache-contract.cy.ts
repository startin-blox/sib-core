import type { CacheManagerInterface } from '../../../src/libs/store/cache/CacheManager.ts';
import { InMemoryCacheManager } from '../../../src/libs/store/cache/InMemory.ts';
import { IndexedDBCacheManager } from '../../../src/libs/store/cache/IndexedDb.ts';

type CacheFactory = () => CacheManagerInterface;

const managers: [string, CacheFactory][] = [
  ['InMemoryCacheManager', () => new InMemoryCacheManager()],
  ['IndexedDBCacheManager', () => new IndexedDBCacheManager()],
];

for (const [name, createCache] of managers) {
  describe(`CacheManager contract: ${name}`, () => {
    let cache: CacheManagerInterface;

    beforeEach(async () => {
      cache = createCache();
      await cache.clear();
    });

    it('stores and retrieves a resource by @id and URL via set', async () => {
      const resource = { '@id': 'urn:test-id', name: 'Test Resource' };
      await cache.set('http://example.com/resource', resource as any);

      expect(await cache.getById('urn:test-id')).to.deep.equal(resource);
      expect(await cache.getByUrl('http://example.com/resource')).to.deep.equal(
        resource,
      );
      expect(await cache.getIdByUrl('http://example.com/resource')).to.equal(
        'urn:test-id',
      );
    });

    it('resolves a resource by @id or URL via get', async () => {
      const resource = { '@id': 'urn:get-id', name: 'Get Resource' };
      await cache.set('/get/resource', resource as any);

      expect(await cache.get('urn:get-id')).to.deep.equal(resource);
      expect(await cache.get('/get/resource')).to.deep.equal(resource);
      expect(await cache.get('/missing')).to.be.undefined;
    });

    it('reports existence by @id and URL via has', async () => {
      const resource = { '@id': 'urn:has', foo: true };
      await cache.set('/has', resource as any);

      expect(await cache.has('urn:has')).to.be.true;
      expect(await cache.has('/has')).to.be.true;
      expect(await cache.has('nope')).to.be.false;
    });

    it('tracks length across set and delete', async () => {
      expect(await cache.length()).to.equal(0);

      await cache.set('/1', { '@id': 'u1' } as any);
      expect(await cache.length()).to.equal(1);

      await cache.set('/2', { '@id': 'u2' } as any);
      expect(await cache.length()).to.equal(2);

      await cache.set('/1-again', { '@id': 'u1' } as any);
      expect(await cache.length()).to.equal(2);

      await cache.delete('u2');
      expect(await cache.length()).to.equal(1);
    });

    it('deletes a resource and its URL mapping via delete', async () => {
      const resource = { '@id': 'urn:delete', name: 'Delete Resource' };
      await cache.set('http://example.com/delete', resource as any);

      expect(await cache.delete('urn:delete')).to.be.true;
      expect(await cache.getById('urn:delete')).to.be.undefined;
      expect(await cache.getByUrl('http://example.com/delete')).to.be.undefined;
      expect(await cache.has('urn:delete')).to.be.false;
      expect(await cache.has('http://example.com/delete')).to.be.false;
      expect(await cache.delete('urn:delete')).to.be.false;
    });

    it('clears resources and URL mappings via clear', async () => {
      const resource = { '@id': 'urn:clear', name: 'Clear Resource' };
      await cache.set('http://example.com/clear', resource as any);

      await cache.clear();

      expect(await cache.length()).to.equal(0);
      expect(await cache.getById('urn:clear')).to.be.undefined;
      expect(await cache.getByUrl('http://example.com/clear')).to.be.undefined;
      expect(await cache.has('urn:clear')).to.be.false;
      expect(await cache.has('http://example.com/clear')).to.be.false;
    });

    it('links a URL with an @id via linkUrlWithId', async () => {
      await cache.linkUrlWithId('/relative/path', {
        '@id': 'urn:linked',
      } as any);

      expect(await cache.has('/relative/path')).to.be.true;
      expect(await cache.has('urn:linked')).to.be.true;
      expect(await cache.getIdByUrl('/relative/path')).to.equal('urn:linked');
      expect(await cache.getById('urn:linked')).to.deep.equal({
        '@id': 'urn:linked',
      });
      expect(await cache.getByUrl('/relative/path')).to.deep.equal({
        '@id': 'urn:linked',
      });
    });

    it('maps two URLs to the same @id', async () => {
      const resource = { '@id': 'urn:multi', name: 'Shared' };
      await cache.set('/url1', resource as any);
      await cache.set('/url2', resource as any);

      expect(await cache.length()).to.equal(1);
      expect(await cache.getByUrl('/url1')).to.deep.equal(resource);
      expect(await cache.getByUrl('/url2')).to.deep.equal(resource);
      expect(await cache.getIdByUrl('/url1')).to.equal('urn:multi');
      expect(await cache.getIdByUrl('/url2')).to.equal('urn:multi');
      expect(await cache.has('/url1')).to.be.true;
      expect(await cache.has('/url2')).to.be.true;
    });

    it('removes every URL mapping when deleting by @id', async () => {
      const resource = { '@id': 'urn:multi-delete', name: 'Shared' };
      await cache.set('/x', resource as any);
      await cache.set('/y', resource as any);

      expect(await cache.delete('urn:multi-delete')).to.be.true;

      expect(await cache.getById('urn:multi-delete')).to.be.undefined;
      expect(await cache.getByUrl('/x')).to.be.undefined;
      expect(await cache.getByUrl('/y')).to.be.undefined;
      expect(await cache.getIdByUrl('/x')).to.be.undefined;
      expect(await cache.getIdByUrl('/y')).to.be.undefined;
      expect(await cache.has('/x')).to.be.false;
      expect(await cache.has('/y')).to.be.false;
    });

    it('removes every URL mapping when deleting by URL', async () => {
      const resource = { '@id': 'urn:multi-delete-url', name: 'Shared' };
      await cache.set('/x', resource as any);
      await cache.set('/y', resource as any);

      expect(await cache.delete('/x')).to.be.true;

      expect(await cache.getById('urn:multi-delete-url')).to.be.undefined;
      expect(await cache.getByUrl('/x')).to.be.undefined;
      expect(await cache.getByUrl('/y')).to.be.undefined;
      expect(await cache.getIdByUrl('/x')).to.be.undefined;
      expect(await cache.getIdByUrl('/y')).to.be.undefined;
      expect(await cache.has('/x')).to.be.false;
      expect(await cache.has('/y')).to.be.false;
    });

    it('caches a URL again after the resource was deleted by @id', async () => {
      await cache.set('/relinked', { '@id': 'urn:relinked' } as any);
      expect(await cache.delete('urn:relinked')).to.be.true;

      await cache.linkUrlWithId('/relinked', {
        '@id': 'urn:relinked',
        name: 'Relinked',
      } as any);

      expect(await cache.getIdByUrl('/relinked')).to.equal('urn:relinked');
      expect(await cache.getByUrl('/relinked')).to.deep.equal({
        '@id': 'urn:relinked',
        name: 'Relinked',
      });
    });

    it('keeps arrays of objects', async () => {
      const resource = {
        '@id': 'urn:container',
        '@type': 'ldp:Container',
        'ldp:contains': [
          { '@id': 'urn:child-1', name: 'First', permissions: ['view'] },
          { '@id': 'urn:child-2', name: 'Second' },
        ],
      };
      await cache.set('/container', resource as any);

      const cached = await cache.getById('urn:container');
      expect(cached).to.deep.equal(resource);
      expect(cached?.['ldp:contains']).to.have.length(2);
    });

    it('keeps a resource property named id', async () => {
      const resource = {
        '@id': 'urn:own-id',
        id: 'own-id-property',
        name: 'Own id',
      };
      await cache.set('/own-id', resource as any);

      expect(await cache.getById('urn:own-id')).to.deep.equal(resource);
      expect(await cache.get('/own-id')).to.deep.equal(resource);
    });
  });
}
