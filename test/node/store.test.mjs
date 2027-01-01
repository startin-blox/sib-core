// The Node entry of the store, built in dist/node, without any browser shim.
// Run `npm run build` first, then `npm run test:node`.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { StoreService, bindResource, sibStore } from '@startinblox/core/store';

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

describe('Index search of a store which is not the default one', () => {
  let server;
  let base;
  const requests = [];

  const context = {
    idx: 'https://ns.inria.fr/idx/terms#',
    sh: 'http://www.w3.org/ns/shacl#',
    rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
    tc: 'https://cdn.startinblox.com/owl/tems.jsonld#',
  };
  /** An index with one entry for the `cas` titles, which leads to `link`. */
  const index = (path, link) => ({
    '@context': context,
    '@graph': [
      { '@id': `${base}${path}`, '@type': 'idx:Index' },
      {
        '@id': `${base}${path}#entry`,
        '@type': 'idx:IndexEntry',
        'idx:hasShape': {
          '@type': 'sh:NodeShape',
          'sh:property': [
            {
              'sh:path': { '@id': 'rdf:type' },
              'sh:hasValue': { '@id': 'tc:3DObject' },
            },
            {
              'sh:path': { '@id': 'tc:title' },
              ...(path === '/root' ? {} : { 'sh:pattern': 'cas.*' }),
            },
          ],
        },
        ...link,
      },
    ],
  });

  before(async () => {
    server = createServer((req, res) => {
      requests.push([req.url, req.headers.authorization]);
      const to = path => ({ '@id': `${base}${path}` });
      const documents = {
        '/profile': () => ({
          '@graph': [
            {
              '@type': 'foaf:PersonalProfileDocument',
              'foaf:primaryTopic': '#me',
            },
            { '@id': '#me', 'solid:publicTypeIndex': `${base}/types` },
          ],
        }),
        '/types': () => ({
          '@graph': [
            {
              'solid:forClass': 'idx:Index',
              'solid:instance': `${base}/root`,
            },
          ],
        }),
        '/root': () => index('/root', { 'idx:hasSubIndex': to('/titles') }),
        '/titles': () => index('/titles', { 'idx:hasSubIndex': to('/cas') }),
        '/cas': () => index('/cas', { 'idx:hasTarget': to('/object') }),
        '/object': () => ({ '@context': CONTEXT, ...to('/object'), name: 'A' }),
      };
      const document = documents[req.url];
      res.writeHead(document ? 200 : 404, {
        'content-type': 'application/ld+json',
      });
      res.end(JSON.stringify(document?.() ?? {}));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server.closeAllConnections();
    server.close();
  });

  it('asks for the profile, indexes and resources with the fetch of that store', async () => {
    // StoreService gives the same LDP store to every name
    const store = new sibStore.constructor({
      fetchMethod: (url, init) =>
        fetch(url, {
          ...init,
          headers: { ...init.headers, authorization: 'searcher' },
        }),
    });

    const results = await store.queryIndex({
      dataSrcProfile: `${base}/profile`,
      dataRdfType: 'tc:3DObject',
      filterValues: { 'tc:title': { value: 'castle' } },
    });

    assert.deepEqual(
      results.map(result => result['@id']),
      [`${base}/object`],
    );
    // The semantizer reads the root twice
    assert.deepEqual(requests, [
      ['/profile', 'searcher'],
      ['/types', 'searcher'],
      ['/root', 'searcher'],
      ['/root', 'searcher'],
      ['/titles', 'searcher'],
      ['/cas', 'searcher'],
      ['/object', 'searcher'],
    ]);
  });
});

describe('Subscriptions in Node', () => {
  it('binds a resource, reports its deletion, then nothing once ended', async () => {
    let status = 200;
    const id = 'http://store.test/users/1/';
    const store = new sibStore.constructor({
      fetchMethod: (_url, init) => {
        if (init.method === 'DELETE') {
          status = 404;
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        const response = new Response(
          JSON.stringify({ '@context': CONTEXT, '@id': id, name: 'Ada' }),
          { status, headers: { 'content-type': 'application/ld+json' } },
        );
        return Promise.resolve(response);
      },
    });
    const states = [];
    let notify;
    const next = () =>
      new Promise(resolve => {
        notify = resolve;
      });

    let reported = next();
    const stop = bindResource(store, id, state => {
      states.push(state.status);
      if (state.status !== 'loading') notify();
    });
    await reported;
    reported = next();
    await store.delete(id);
    await reported;
    stop();

    assert.deepEqual(states, ['loading', 'ready', 'empty']);
    assert.equal(store.subscriptions.size, 0);
  });
});
