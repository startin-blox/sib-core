import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
/**
 * What a resource of the store answers when its data is not what a resource
 * usually holds: a literal which is empty or in several languages, a type
 * given another way, a reference the store cannot follow, a property which is
 * not a resource.
 */
import { CustomGetter } from '../../../src/libs/store/impl/ldp/custom-getter.ts';

const root = 'https://ldp.example';
const context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  ldp: 'http://www.w3.org/ns/ldp#',
  dcat: 'http://www.w3.org/ns/dcat#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  acl: 'http://www.w3.org/ns/auth/acl#',
  name: 'rdfs:label',
  permissions: 'acl:accessControl',
};

type Server = (url: string) => Response | Promise<Response>;

/** A store whose server is `server`, which keeps what it is asked. */
function storeOf(server: Server) {
  const requests: string[] = [];
  const store = new LdpStore({
    fetchMethod: input => {
      const url = String(input);
      requests.push(url);
      return Promise.resolve(server(url));
    },
  });
  return { store, requests };
}

const jsonLd = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/ld+json' },
  });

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

/** The parts of a store a resource reads, which keep what they are asked. */
function fakeStore(overrides: object = {}) {
  const asked: string[] = [];
  return {
    asked,
    store: {
      _getLanguage: () => 'fr',
      get: (id: string) => {
        asked.push(`get ${id}`);
        return Promise.resolve(null);
      },
      getData: (id: string) => {
        asked.push(`getData ${id}`);
        return Promise.resolve(null);
      },
      cacheResource: async () => {},
      clearCache: (id: string) => {
        asked.push(`clearCache ${id}`);
        return Promise.resolve();
      },
      subscribeResourceTo: () => {},
      ...overrides,
    } as any,
  };
}

/** A resource which is not in a store, read by the given one. */
function resourceOf(data: object | null, store: any = fakeStore().store) {
  return new CustomGetter(
    (data as any)?.['@id'] ?? `${root}/direct`,
    data as object,
    context,
    {},
    '',
    {},
    {},
    store,
  ).getProxy();
}

describe('a resource with literals', () => {
  it('reads the value of a typed literal, whatever it is', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/literals`;
      const { store } = storeOf(() =>
        jsonLd({
          '@context': {
            ex: `${root}/vocab#`,
            xsd: 'http://www.w3.org/2001/XMLSchema#',
            count: { '@id': 'ex:count', '@type': 'xsd:integer' },
            done: { '@id': 'ex:done', '@type': 'xsd:boolean' },
            comment: { '@id': 'ex:comment', '@type': 'xsd:string' },
            title: { '@id': 'ex:title', '@language': 'en' },
          },
          '@id': id,
          count: 0,
          done: false,
          comment: '',
          title: 'A title',
        }),
      );

      const resource: any = await store.getData(id, context);

      expect(await resource.count).to.equal(0);
      expect(await resource.done).to.equal(false);
      expect(await resource.comment).to.equal('');
      expect(await resource.title).to.equal('A title');
    });
  });

  it('reads the values of a literal which is not in several languages', () => {
    cy.wrap(null).then(() => {
      const getter = resourceOf({ '@id': `${root}/direct` });
      const value = { '@value': 'Ada', '@language': 'en' };

      expect(getter.getLiteralValue(value)).to.equal('Ada');
      expect(
        getter.getLiteralValue([value, { '@value': 'Ada' }]),
      ).to.deep.equal([value, { '@value': 'Ada' }]);
      expect(getter.getLiteralValue([])).to.equal(null);
      expect(getter.getLiteralValue('Ada')).to.equal('Ada');
      expect(getter.getLiteralValue(null)).to.equal(null);
    });
  });
});

describe('a resource with references', () => {
  it('gives the address of a file which is not RDF, without asking for it', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/with-a-photo`;
      const { store, requests } = storeOf(() => jsonLd({}));
      const resource: any = await store.getData(id, context, '', {
        '@context': context,
        '@id': id,
        photo: { '@id': `${root}/photo.png` },
      });

      expect(await resource.photo).to.equal(`${root}/photo.png`);
      expect(requests).to.have.length(0);
    });
  });

  it('gives the address of a resource the server refuses', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/with-a-friend`;
      const friendId = `${root}/friend`;
      const { store, requests } = storeOf(url =>
        url === friendId ? jsonLd({ detail: 'Not found.' }, 404) : jsonLd({}),
      );
      const resource: any = await store.getData(id, context, '', {
        '@context': context,
        '@id': id,
        friend: { '@id': friendId },
      });

      expect(await resource.friend).to.equal(friendId);
      expect(requests).to.deep.equal([friendId]);
      expect(await store.get(friendId)).to.equal(null);
    });
  });

  it('gives the address back when the store fails', () => {
    cy.wrap(null).then(async () => {
      const failure = new Error('The store is down.');
      const friendId = `${root}/friend`;
      const { store } = fakeStore({
        getData: () => Promise.reject(failure),
      });
      const resource: any = resourceOf(
        { '@id': `${root}/direct`, friend: { '@id': friendId } },
        store,
      );

      const warnings = await recorded('warn', () => resource.friend);

      expect(await resource.friend).to.equal(friendId);
      expect(warnings).to.have.length(1);
      expect(warnings[0]).to.deep.equal([
        'Failed to fetch resource:',
        friendId,
        failure,
      ]);
    });
  });

  it('gives the address of a file which is not RDF, even when it is described', () => {
    cy.wrap(null).then(async () => {
      const { store, asked } = fakeStore();
      const resource: any = resourceOf(
        {
          '@id': `${root}/direct`,
          document: { '@id': `${root}/report.pdf`, name: 'A report' },
        },
        store,
      );

      expect(await resource.document).to.equal(`${root}/report.pdf`);
      expect(asked).to.have.length(0);
    });
  });

  it('reads nothing through a value which is not a resource', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/with-a-name`;
      const { store } = storeOf(() => jsonLd({}));
      const resource: any = await store.getData(id, context, '', {
        '@context': context,
        '@id': id,
        name: 'Ada',
      });

      expect(await resource.name).to.equal('Ada');
      expect(await resource['name.first']).to.equal(undefined);
      // A path which is not a name reads nothing either
      expect(await resource['']).to.equal(undefined);
      expect(await resource[null as any]).to.equal(undefined);
    });
  });
});

describe('a resource with types', () => {
  it('tells the types it has', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/typed`;
      const { store } = storeOf(() =>
        jsonLd({
          '@context': context,
          '@id': id,
          '@type': ['ldp:Container', 'foaf:Agent'],
          'ldp:contains': [],
        }),
      );

      const resource: any = await store.getData(id, context);

      expect(resource.getType()).to.deep.equal(['ldp:Container', 'foaf:Agent']);
      expect(resource.hasType('ldp:Container')).to.equal(true);
      expect(resource.hasType('dcat:Catalog')).to.equal(false);
      expect(resource.isContainer()).to.equal(true);
      expect(await resource['ldp:contains']).to.deep.equal([]);
    });
  });

  it('tells a container by a type which is not a keyword', () => {
    cy.wrap(null).then(() => {
      const container = 'http://www.w3.org/ns/ldp#Container';

      expect(
        resourceOf({ '@id': `${root}/a`, type: container }).isContainer(),
      ).to.equal(true);
      expect(
        resourceOf({
          '@id': `${root}/b`,
          type: ['http://xmlns.com/foaf/0.1/Agent', container],
        }).isContainer(),
      ).to.equal(true);
      expect(
        resourceOf({
          '@id': `${root}/c`,
          type: 'http://xmlns.com/foaf/0.1/Agent',
        }).isContainer(),
      ).to.equal(false);
      expect(resourceOf({ '@id': `${root}/d` }).isContainer()).to.equal(false);
    });
  });
});

describe('a resource which is not complete', () => {
  it('reads an anonymous node from the cache, which is always complete', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/with-anonymous-friend`;
      const { store, requests } = storeOf(() =>
        jsonLd({
          '@context': context,
          '@id': id,
          friend: { name: 'Anonymous' },
        }),
      );

      const resource: any = await store.getData(id, context);
      const friend = await resource.friend;

      expect(friend.isFullResource()).to.equal(true);
      expect(await friend.name).to.equal('Anonymous');
      // The node has no address to ask for
      expect(requests).to.deep.equal([id]);
    });
  });

  it('reads nothing when it has no data or no identifier', () => {
    cy.wrap(null).then(() => {
      const empty: any = resourceOf(null);
      expect(empty.anything).to.equal(undefined);
      expect(resourceOf({ name: 'Nobody' })['@id']).to.equal(undefined);
    });
  });

  it('gives no list for a list which is not one', () => {
    cy.wrap(null).then(async () => {
      const resource = resourceOf({
        '@id': `${root}/empty-list`,
        'http://www.w3.org/ns/ldp#contains': '',
      });

      expect(await resource.getLdpContains()).to.equal(null);
      expect(resource.isArray()).to.equal(false);
      // Data which is a list itself is an array
      expect(resourceOf([] as any).isArray()).to.equal(true);
    });
  });
});

describe('a resource with permissions', () => {
  it('gives a single permission as a list', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/with-a-permission`;
      const { store } = storeOf(() => jsonLd({}));
      const resource: any = await store.getData(id, context, '', {
        '@context': context,
        '@id': id,
        permissions: { '@id': 'acl:Read' },
      });

      expect(await resource.permissions).to.deep.equal([
        { '@id': 'http://www.w3.org/ns/auth/acl#Read' },
      ]);
    });
  });

  it('gives no permission when it has none', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/without-permission`;
      const { store, requests } = storeOf(() =>
        jsonLd({ '@context': context, '@id': id, name: 'Ada' }),
      );
      const resource: any = await store.getData(id, context);

      // The resource is asked again, in case the server gives its permissions
      expect(await resource.permissions).to.deep.equal([]);
      expect(requests).to.deep.equal([id, id]);
    });
  });
});

describe('a resource read outside of the store', () => {
  it('is named by its compacted identifier', () => {
    cy.wrap(null).then(() => {
      const resource = resourceOf({
        '@id': 'http://www.w3.org/ns/ldp#Container',
      });

      expect(resource.toString()).to.equal('ldp:Container');
      expect(String(resource)).to.equal('ldp:Container');
      expect(`${resource}`).to.equal('ldp:Container');
      // An identifier of another vocabulary is left as it is
      expect(resourceOf({ '@id': `${root}/me` }).toString()).to.equal(
        `${root}/me`,
      );
    });
  });

  it('asks the store for an anonymous node instead of fetching it', () => {
    cy.wrap(null).then(async () => {
      const { store, asked } = fakeStore();

      await resourceOf({ '@id': `${root}/direct` }, store).getResource(
        '_:b0',
        {},
        `${root}/parent`,
      );

      expect(asked).to.deep.equal([`get _:b0${root}/parent`]);
    });
  });

  it('refuses an address which is not a URL', () => {
    cy.wrap(null).then(async () => {
      const resource = resourceOf({ '@id': `${root}/direct` });

      expect(resource._isResolvableAsRdf('http://[')).to.equal(false);
      expect(resource._isResolvableAsRdf(`${root}/me`)).to.equal(true);
    });
  });

  it('clears itself from the cache', () => {
    cy.wrap(null).then(async () => {
      const id = `${root}/to-clear`;
      const { store } = storeOf(() =>
        jsonLd({ '@context': context, '@id': id, name: 'Ada' }),
      );
      const resource: any = await store.getData(id, context);

      await resource.clearCache();

      expect(await store.get(id)).to.equal(null);
    });
  });
});
