// The Node entry of the store, built in dist/node, without any browser shim.
// Run `npm run build` first, then `npm run test:node`.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { StoreService, sibStore } from '@startinblox/core/store';

const CONTEXT = {
  '@vocab': 'https://example.org/vocab#',
  ldp: 'http://www.w3.org/ns/ldp#',
};

describe('Node entry of the store', () => {
  let server;
  let base;
  let requests = [];

  before(async () => {
    server = createServer((req, res) => {
      requests.push(req.url);
      const ada = {
        '@id': `${base}/users/1/`,
        name: 'Ada',
        profile: { '@id': `${base}/profiles/1/` },
      };
      const resources = {
        '/users/': {
          '@id': `${base}/users/`,
          '@type': 'ldp:Container',
          'ldp:contains': [{ '@id': ada['@id'] }],
        },
        '/users/1/': ada,
        '/profiles/1/': { '@id': `${base}/profiles/1/`, city: 'London' },
      };
      const resource = resources[req.url];
      res.writeHead(resource ? 200 : 404, {
        'content-type': 'application/ld+json',
      });
      res.end(JSON.stringify({ '@context': CONTEXT, ...resource }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server.closeAllConnections();
    server.close();
  });

  beforeEach(async () => {
    await sibStore.cache.clear();
    requests = [];
  });

  it('is the build for Node, and needs no browser global', () => {
    assert.match(
      import.meta.resolve('@startinblox/core/store'),
      /\/dist\/node\/store\.js$/,
    );
    assert.equal(globalThis.window, undefined);
    assert.equal(globalThis.document, undefined);
    assert.equal(StoreService.getInstance(), sibStore);
  });

  it('reads a JSON-LD resource', async () => {
    const user = await sibStore.getData(`${base}/users/1/`);
    assert.equal(user['@id'], `${base}/users/1/`);
    assert.equal(await user.name, 'Ada');
  });

  it('reads a container and its items', async () => {
    const users = await sibStore.getData(`${base}/users/`);
    const items = await users['ldp:contains'];
    assert.deepEqual(
      items.map(item => item['@id']),
      [`${base}/users/1/`],
    );
    assert.equal(await items[0].name, 'Ada');
  });

  it('follows a nested property', async () => {
    const user = await sibStore.getData(`${base}/users/1/`);
    assert.equal(await user['profile.city'], 'London');
    assert.deepEqual(requests, ['/users/1/', '/profiles/1/']);
  });

  it('serves a resource from the cache until it is cleared', async () => {
    const id = `${base}/users/1/`;
    await sibStore.getData(id);
    const cached = await sibStore.getData(id);
    assert.equal(await cached.name, 'Ada');
    assert.equal(await (await sibStore.get(id)).name, 'Ada');
    assert.deepEqual(requests, ['/users/1/']);

    await sibStore.clearCache(id);
    assert.equal(await sibStore.get(id), null);
    await sibStore.getData(id);
    assert.deepEqual(requests, ['/users/1/', '/users/1/']);
  });
});
