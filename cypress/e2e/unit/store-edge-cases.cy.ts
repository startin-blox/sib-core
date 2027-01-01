/**
 * LdpStore with servers which refuse or fail a request, answer something else
 * than a resource, or answer an empty or paginated container: what the store
 * gives back, what it keeps in cache, and what it asks again.
 */
import PubSub from 'pubsub-js';
import { InMemoryCacheManager } from '../../../src/libs/store/cache/InMemory.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';

const root = 'https://ldp.example';
const context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  ldp: 'http://www.w3.org/ns/ldp#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  acl: 'http://www.w3.org/ns/auth/acl#',
  name: 'rdfs:label',
  permissions: 'acl:accessControl',
};

type Request = { url: string; method: string; headers: any; body: any };
type Server = (request: Request) => Response | Promise<Response>;

/** A store whose server is `server`, which keeps what it is asked. */
function storeOf(server: Server, cacheManager?: InMemoryCacheManager) {
  const requests: Request[] = [];
  const store = new LdpStore({
    cacheManager,
    fetchMethod: (input, init) => {
      const request = {
        url: String(input),
        method: init?.method ?? 'GET',
        headers: init?.headers,
        body: init?.body,
      };
      requests.push(request);
      return Promise.resolve(server(request));
    },
  });
  return { store, requests };
}

const jsonLd = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/ld+json' },
  });

const urls = (requests: Request[]) => requests.map(request => request.url);

/** What a promise gives: its value, or its error. */
const settled = <T>(promise: Promise<T>) =>
  promise.then(
    value => ({ value, error: undefined }),
    (error: any) => ({ value: undefined, error }),
  );

/** Resolves when the store tells that `id` changed. */
function notified(id: string): Promise<void> {
  return new Promise(resolve => {
    const token = PubSub.subscribe(id, () => {
      PubSub.unsubscribe(token);
      resolve();
    });
  });
}

/** What `console[name]` is given while `run` runs. */
async function recorded(
  name: 'error' | 'warn',
  run: () => Promise<unknown>,
): Promise<any[][]> {
  const calls: any[][] = [];
  const original = console[name];
  console[name] = (...args: any[]) => {
    calls.push(args);
  };
  try {
    await run();
  } finally {
    console[name] = original;
  }
  return calls;
}

describe('LdpStore with a server which refuses or fails', () => {
  for (const status of [401, 403, 404, 500]) {
    it(`answers null and keeps nothing when the server answers ${status}`, () => {
      cy.wrap(null).then(async () => {
        const id = `${root}/refused/${status}`;
        const { store, requests } = storeOf(() =>
          jsonLd({ detail: 'Nothing for you.' }, status),
        );

        expect(await store.getData(id, context)).to.equal(null);
        expect(await store.get(id)).to.equal(null);
        expect(await store.cache.has(id)).to.equal(false);
        expect(store.loadingList.size).to.equal(0);

        // Nothing was kept: the next call asks the server again
        expect(await store.getData(id, context)).to.equal(null);
        expect(urls(requests)).to.deep.equal([id, id]);
      });
    });
  }

  it('answers null and reports the error when the request fails', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/unreachable`;
      const failure = new TypeError('Failed to fetch');
      const { store } = storeOf(() => Promise.reject(failure));

      const errors = await recorded('error', () => store.getData(id, context));

      expect(await store.get(id)).to.equal(null);
      expect(store.loadingList.size).to.equal(0);
      expect(errors).to.have.length(1);
      expect(errors[0]).to.deep.equal([id, failure]);
    });
  });

  it('answers null and warns when the answer is not RDF', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/login-page`;
      const { store } = storeOf(
        () =>
          new Response(
            '<!DOCTYPE html><html><body>Please log in</body></html>',
            {
              headers: { 'content-type': 'text/html; charset=utf-8' },
            },
          ),
      );

      const warnings = await recorded('warn', () => store.getData(id, context));

      expect(await store.get(id)).to.equal(null);
      expect(warnings).to.have.length(1);
      expect(warnings[0][0]).to.contain('skipping non-RDF response');
      expect(warnings[0][0]).to.contain('text/html');
      expect(warnings[0][0]).to.contain(id);
    });
  });

  it('gives the answer back when it has no identifier', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/anonymous-answer`;
      const answer = { '@type': 'foaf:Person', name: 'Nobody' };
      const { store } = storeOf(() => jsonLd(answer));

      // The document is not a resource of the store: it is given as fetched
      expect(await store.getData(id, context)).to.deep.equal(answer);
      expect(await store.get(id)).to.equal(null);
      // It is only kept under the identifier the graph gave it
      expect(await store.cache.length()).to.equal(1);
    });
  });

  it('refuses a write the server does not allow', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/read-only`;
      const { store, requests } = storeOf(() => jsonLd({}, 403));

      const result = await settled(
        store.patch({ '@context': context, name: 'Edited' }, id),
      );

      expect(result.value).to.equal(undefined);
      expect(result.error).to.be.instanceOf(Response);
      expect(result.error.status).to.equal(403);
      // The resource was neither cleared nor fetched again
      expect(requests.map(request => request.method)).to.deep.equal(['PATCH']);
      expect(await store.get(id)).to.equal(null);
    });
  });

  it('refuses a method it does not know', () => {
    cy.wrap(null).then(async () => {
      const { store, requests } = storeOf(() => jsonLd({}));

      const result = await settled(
        (store as any)._updateResource('DELETE', { '@context': context }, root),
      );

      expect(result.error).to.be.instanceOf(Error);
      expect(result.error.message).to.equal('Error: method not allowed');
      expect(requests).to.have.length(0);
    });
  });

  it('sends nothing for an id it cannot expand', () => {
    cy.wrap(null).then(async () => {
      const { store, requests } = storeOf(() => jsonLd({}));

      expect(await store.patch({ '@context': context }, '')).to.equal(null);
      expect(await store.put({ '@context': context }, '')).to.equal(null);
      expect(await store.post({ '@context': context }, '')).to.equal(null);
      expect(await store.delete('')).to.equal(null);
      expect(requests).to.have.length(0);
    });
  });

  it('keeps the resource in its container when the deletion is refused', () => {
    cy.wrap(null).then(async () => {
      const containerId = `${root}/members/`;
      const itemId = `${root}/members/1`;
      const { store, requests } = storeOf(({ url, method }) =>
        method === 'DELETE'
          ? jsonLd({ detail: 'Forbidden.' }, 403)
          : jsonLd({
              '@context': context,
              '@id': url,
              '@type': 'ldp:Container',
              'ldp:contains': [{ '@id': itemId, name: 'Ada' }],
            }),
      );
      await store.getData(containerId, context);

      // The containers which list the resource are told, and fetched again
      const told = notified(containerId);
      const deleted = await store.delete(itemId);
      expect(deleted?.status).to.equal(403);
      await told;

      const container: any = await store.get(containerId);
      const children = await container['ldp:contains'];
      expect(children.map((child: any) => child['@id'])).to.deep.equal([
        itemId,
      ]);
      expect(
        requests.map(request => `${request.method} ${request.url}`),
      ).to.deep.equal([
        `GET ${containerId}`,
        `DELETE ${itemId}`,
        `GET ${containerId}`,
      ]);
      const item: any = await store.get(itemId);
      expect(await item.name).to.equal('Ada');
    });
  });
});

describe('LdpStore with empty containers', () => {
  it('reads an empty container without asking for anything else', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/empty/`;
      const { store, requests } = storeOf(() =>
        jsonLd({
          '@context': context,
          '@id': id,
          '@type': 'ldp:Container',
          'ldp:contains': [],
        }),
      );

      const container: any = await store.getData(id, context);

      expect(container.isContainer()).to.equal(true);
      expect(await container['ldp:contains']).to.deep.equal([]);
      expect(store.subscriptionIndex.size).to.equal(0);
      expect(urls(requests)).to.deep.equal([id]);
    });
  });

  it('reads a container which has no member at all', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/without-members/`;
      const { store } = storeOf(() =>
        jsonLd({
          '@context': context,
          '@id': id,
          '@type': 'ldp:Container',
          name: 'Nothing here',
        }),
      );

      const container: any = await store.getData(id, context);

      expect(container.isContainer()).to.equal(true);
      expect(await container['ldp:contains']).to.deep.equal([]);
      expect(await container.name).to.equal('Nothing here');
    });
  });

  it('fetches a member which is only listed when one of its properties is read', () => {
    cy.wrap(null).then(async () => {
      const containerId = `${root}/listed/`;
      const itemId = `${root}/listed/1`;
      const { store, requests } = storeOf(({ url }) =>
        jsonLd(
          url === containerId
            ? {
                '@context': context,
                '@id': containerId,
                '@type': 'ldp:Container',
                'ldp:contains': [{ '@id': itemId }],
              }
            : { '@context': context, '@id': itemId, name: 'Ada' },
        ),
      );

      const container: any = await store.getData(containerId, context);
      const [member] = await container['ldp:contains'];
      expect(member.isFullResource()).to.equal(false);
      expect(urls(requests)).to.deep.equal([containerId]);

      expect(await member.name).to.equal('Ada');
      expect(member.isFullResource()).to.equal(true);
      expect(urls(requests)).to.deep.equal([containerId, itemId]);
    });
  });
});

describe('LdpStore with pages and searches asked to the server', () => {
  const containerId = `${root}/items/`;
  const items = [1, 2, 3, 4, 5].map(number => ({
    '@id': `${root}/items/${number}`,
    name: `Item ${number}`,
  }));

  /** The page of the container which `url` asks for. */
  const pageOf = (url: string) => {
    const query = new URL(url).searchParams;
    const offset = Number(query.get('offset'));
    const limit = Number(query.get('limit'));
    return items.slice(offset, offset + limit);
  };

  const ids = async (container: any) =>
    (await container['ldp:contains']).map((member: any) => member['@id']);

  it('asks for the page it is given and serves what the server answers', () => {
    cy.wrap(null).then(async () => {
      const { store, requests } = storeOf(({ url }) =>
        jsonLd({
          '@context': context,
          '@id': containerId,
          '@type': 'ldp:Container',
          'ldp:contains': pageOf(url),
        }),
      );
      const page = { offset: 1, limit: 2 };

      const container: any = await store.getData(
        containerId,
        context,
        '',
        undefined,
        false,
        page,
      );

      expect(urls(requests)).to.deep.equal([`${containerId}?limit=2&offset=1`]);
      expect(await ids(container)).to.deep.equal([
        `${root}/items/2`,
        `${root}/items/3`,
      ]);
      // The members of the page are told to belong to the container
      expect(store.subscriptionIndex.get(`${root}/items/2`)).to.deep.equal([
        containerId,
      ]);
      const cached: any = await store.get(containerId, page);
      expect(await ids(cached)).to.deep.equal([
        `${root}/items/2`,
        `${root}/items/3`,
      ]);
    });
  });

  it('reads a page past the end as an empty container', () => {
    cy.wrap(null).then(async () => {
      const { store, requests } = storeOf(({ url }) =>
        jsonLd({
          '@context': context,
          '@id': containerId,
          '@type': 'ldp:Container',
          'ldp:contains': pageOf(url),
        }),
      );

      const container: any = await store.getData(
        containerId,
        context,
        '',
        undefined,
        false,
        { offset: 10, limit: 2 },
      );

      expect(urls(requests)).to.deep.equal([
        `${containerId}?limit=2&offset=10`,
      ]);
      expect(container.isContainer()).to.equal(true);
      expect(await ids(container)).to.deep.equal([]);
    });
  });

  it('asks for a search, with the method it is given or the default one', () => {
    cy.wrap(null).then(async () => {
      const { store, requests } = storeOf(({ url }) =>
        jsonLd({
          '@context': context,
          '@id': containerId,
          '@type': 'ldp:Container',
          'ldp:contains': url.includes('search-terms') ? [items[0]] : [],
        }),
      );
      const search = { fields: ['first name', 'last_name'], value: 'Ada L.' };

      const found: any = await store.getData(
        containerId,
        context,
        '',
        undefined,
        false,
        undefined,
        search,
      );
      await store.getData(
        containerId,
        context,
        '',
        undefined,
        false,
        undefined,
        {
          ...search,
          method: 'full text',
        },
      );

      expect(await ids(found)).to.deep.equal([`${root}/items/1`]);
      expect(urls(requests)).to.deep.equal([
        `${containerId}?search-fields=first%20name,last_name&search-terms=Ada%20L.&search-method=ibasic`,
        `${containerId}?search-fields=first%20name,last_name&search-terms=Ada%20L.&search-method=full%20text`,
      ]);
    });
  });
});

describe('LdpStore with a cache which misbehaves', () => {
  it('is fresh or missing with a cache which does not expire', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/no-expiry`;
      const cache: any = new InMemoryCacheManager();
      delete cache.getStatus;
      const { store, requests } = storeOf(
        () => jsonLd({ '@context': context, '@id': id, name: 'Ada' }),
        cache,
      );

      expect(await store.getCacheStatus(id)).to.equal('missing');
      const resource: any = await store.getData(id, context);
      expect(await resource.name).to.equal('Ada');
      expect(await store.getCacheStatus(id)).to.equal('fresh');

      // The resource is served without asking the server again
      expect(await store.getData(id, context)).to.equal(resource);
      expect(urls(requests)).to.deep.equal([id]);
    });
  });

  it('goes on after a merge which failed', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/merge-fails`;
      const failure = new Error('The database is closed.');
      const cache: any = new InMemoryCacheManager();
      const read = cache.get.bind(cache);
      let reads = 0;
      // The first read is the one of the merge of the first load
      cache.get = (...args) =>
        ++reads === 1 ? Promise.reject(failure) : read(...args);
      const { store, requests } = storeOf(
        () => jsonLd({ '@context': context, '@id': id, name: 'Ada' }),
        cache,
      );

      const errors = await recorded('error', () => store.getData(id, context));
      expect(errors).to.have.length(1);
      expect(errors[0]).to.deep.equal([id, failure]);
      expect(store.loadingList.size).to.equal(0);

      // The merge which failed did not block the next one
      const resource: any = await store.getData(id, context);
      expect(await resource.name).to.equal('Ada');
      expect(resource.isFullResource()).to.equal(true);
      expect(urls(requests)).to.deep.equal([id, id]);
    });
  });

  it('keeps plain data as it is', () => {
    cy.wrap(null).then(async () => {
      const { store } = storeOf(() => jsonLd({}));
      const plain = { '@id': `${root}/plain`, value: 1 };

      await store.cacheResource(plain['@id'], plain);

      expect(await store.get(plain['@id'])).to.equal(plain);
    });
  });

  it('saves a link, and keeps it in memory when the cache cannot save it', () => {
    cy.wrap(null).then(async () => {
      const containerId = `${root}/links/`;
      const otherId = `${root}/links-of-others/`;
      const itemId = `${root}/links/1`;
      const cache: any = new InMemoryCacheManager();
      const saved: unknown[] = [];
      let savingFails = false;
      cache.addSubscriptions = subscriptions => {
        if (savingFails)
          return Promise.reject(new Error('The quota has been exceeded.'));
        saved.push(...subscriptions);
        return Promise.resolve();
      };
      const { store } = storeOf(
        ({ url }) =>
          jsonLd({
            '@context': context,
            '@id': url,
            '@type': 'ldp:Container',
            'ldp:contains': [{ '@id': itemId }],
          }),
        cache,
      );
      await store.getData(containerId, context);
      expect(saved).to.deep.equal([
        { kind: 'container', resourceId: itemId, subscriberId: containerId },
      ]);

      savingFails = true;
      const errors = await recorded('error', async () => {
        store.subscribeResourceTo(otherId, itemId);
        // The saving of the link is not awaited: let it fail
        await new Promise(resolve => setTimeout(resolve, 0));
      });

      expect(errors).to.have.length(1);
      expect(errors[0][0]).to.equal(itemId);
      expect(errors[0][1].message).to.equal('The quota has been exceeded.');
      expect(store.subscriptionIndex.get(itemId)).to.deep.equal([
        containerId,
        otherId,
      ]);
    });
  });

  it('saves no link without a resource or a subscriber', () => {
    cy.wrap(null).then(async () => {
      const cache: any = new InMemoryCacheManager();
      const saved: unknown[] = [];
      cache.addSubscriptions = subscriptions => {
        saved.push(...subscriptions);
        return Promise.resolve();
      };
      const { store } = storeOf(() => jsonLd({}), cache);

      store.subscribeResourceTo('', `${root}/member`);
      store.subscribeResourceTo(`${root}/container`, '');
      store.subscribeVirtualContainerTo('', `${root}/member`);

      expect(saved).to.have.length(0);
    });
  });

  it('tells the containers saved in the cache about a deletion', () => {
    cy.wrap(null).then(async () => {
      const itemId = `${root}/shared/1`;
      const containerIds = [`${root}/shared/`, `${root}/saved/`];
      const cache: any = new InMemoryCacheManager();
      cache.getSubscribers = async kind =>
        kind === 'container' ? [containerIds[1]] : [];
      const { store, requests } = storeOf(
        ({ url, method }) =>
          method === 'DELETE'
            ? new Response(null, { status: 204 })
            : jsonLd({
                '@context': context,
                '@id': url,
                '@type': 'ldp:Container',
                'ldp:contains':
                  url === containerIds[0] ? [{ '@id': itemId }] : [],
              }),
        cache,
      );
      // The second container is only known by the cache
      await store.getData(containerIds[0], context);
      await store.getData(containerIds[1], context);
      requests.length = 0;

      const told = Promise.all(containerIds.map(notified));
      await store.delete(itemId);
      await told;

      expect(
        requests.map(request => `${request.method} ${request.url}`),
      ).to.deep.equal([
        `DELETE ${itemId}`,
        `GET ${containerIds[0]}`,
        `GET ${containerIds[1]}`,
      ]);
    });
  });

  it('goes on with the links it knows when the cache cannot read them', () => {
    cy.wrap(null).then(async () => {
      const containerId = `${root}/known/`;
      const itemId = `${root}/known/1`;
      const cache: any = new InMemoryCacheManager();
      const failure = new Error('The database is closed.');
      cache.getSubscribers = () => Promise.reject(failure);
      const { store, requests } = storeOf(
        ({ url, method }) =>
          method === 'DELETE'
            ? new Response(null, { status: 204 })
            : jsonLd({
                '@context': context,
                '@id': url,
                '@type': 'ldp:Container',
                'ldp:contains': [{ '@id': itemId }],
              }),
        cache,
      );
      await store.getData(containerId, context);
      requests.length = 0;

      const told = notified(containerId);
      const errors = await recorded('error', async () => {
        await store.delete(itemId);
        await told;
      });

      expect(errors).to.have.length(2);
      expect(errors[0]).to.deep.equal([itemId, failure]);
      expect(
        requests.map(request => `${request.method} ${request.url}`),
      ).to.deep.equal([`DELETE ${itemId}`, `GET ${containerId}`]);
    });
  });
});

describe('LdpStore with options and contexts', () => {
  it('applies the options given before any data was requested', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/with-options`;
      const session = Promise.resolve({ webId: `${root}/me` });
      const cache: any = new InMemoryCacheManager();
      const asked: string[] = [];
      const { store } = storeOf(
        ({ url }) => jsonLd({ '@context': context, '@id': url, name: 'Ada' }),
        new InMemoryCacheManager(),
      );

      expect(
        store.applyOptions({
          cacheManager: cache,
          session,
          fetchMethod: input => {
            asked.push(String(input));
            return Promise.resolve(
              jsonLd({ '@context': context, '@id': id, name: 'Ada' }),
            );
          },
          // An option the store does not know is left out
          unknown: true,
        } as any),
      ).to.deep.equal(['unknown']);
      expect(store.cache).to.equal(cache);
      expect(await store.getSession()).to.deep.equal({ webId: `${root}/me` });

      const resource: any = await store.getData(id, context);
      expect(await resource.name).to.equal('Ada');
      expect(asked).to.deep.equal([id]);
      expect(await cache.has(id)).to.equal(true);
    });
  });

  it('applies nothing once data went through the store', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/already-loaded`;
      const { store } = storeOf(() =>
        jsonLd({ '@context': context, '@id': id, name: 'Ada' }),
      );
      const cache = store.cache;
      await store.getData(id, context);

      const options = {
        cacheManager: new InMemoryCacheManager(),
        session: Promise.resolve({}),
      };
      expect(store.applyOptions(options)).to.deep.equal([
        'cacheManager',
        'session',
      ]);
      expect(store.cache).to.equal(cache);
      expect(await store.get(id)).to.not.equal(null);
    });
  });

  it('answers a context URL with a document of the application', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/with-context`;
      const contextUrl = `${root}/context.jsonld`;
      const { store } = storeOf(() =>
        jsonLd({ '@context': contextUrl, '@id': id, handle: 'ada' }),
      );
      store.registerContext(contextUrl, () => ({
        '@context': { handle: `${root}/vocab#handle` },
      }));

      const resource: any = await store.getData(id, context);

      expect(resource.getResourceData()).to.have.property(
        `${root}/vocab#handle`,
        'ada',
      );
      expect(await resource.handle).to.equal('ada');
    });
  });
});

describe('LdpStore helpers', () => {
  const { store } = storeOf(() => jsonLd({}));

  it('converts headers', () => {
    cy.wrap(null).then(async () => {
      const headers = store._convertHeaders({
        Accept: 'application/ld+json',
        'DSP-AGREEMENT-ID': 'agreement',
      });

      expect(headers).to.be.instanceOf(Headers);
      expect([...headers.entries()]).to.deep.equal([
        ['accept', 'application/ld+json'],
        ['dsp-agreement-id', 'agreement'],
      ]);
    });
  });

  it('expands and compacts terms with its own context', () => {
    cy.wrap(null).then(async () => {
      expect(store.getExpandedPredicate('ldp:Container', null)).to.equal(
        'http://www.w3.org/ns/ldp#Container',
      );
      // An unknown term is expanded with the vocabulary
      expect(store.getExpandedPredicate('username', null)).to.equal(
        'https://cdn.startinblox.com/owl#username',
      );
      expect(
        store.getCompactedIri('https://cdn.startinblox.com/owl#username', null),
      ).to.equal('username');
      // An IRI of another vocabulary is left as it is
      expect(store.getCompactedIri(`${root}/me`, null)).to.equal(`${root}/me`);
    });
  });

  it('keeps an IRI it cannot resolve', () => {
    cy.wrap(null).then(async () => {
      expect(store._getAbsoluteIri('', null, '')).to.equal('');
      expect(store._getAbsoluteIri(`${root}/me`, null, '')).to.equal(
        `${root}/me`,
      );
      // A relative IRI is resolved against the one of the caller
      expect(store._getAbsoluteIri('me', null, `${root}/users/`)).to.equal(
        `${root}/users/me`,
      );
      // An IRI which is not a URL is left as it is
      expect(store._getAbsoluteIri('http://[', null, '')).to.equal('http://[');
    });
  });
});
