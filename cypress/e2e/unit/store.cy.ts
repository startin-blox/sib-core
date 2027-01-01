import PubSub from 'pubsub-js';
import { IndexedDBCacheManager } from '../../../src/libs/store/cache/IndexedDb.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
import { StoreService } from '../../../src/libs/store/storeService.ts';

const baseUrl = Cypress.config().baseUrl;

const base_context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  ldp: 'http://www.w3.org/ns/ldp#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  name: 'rdfs:label',
  acl: 'http://www.w3.org/ns/auth/acl#',
  permissions: 'acl:accessControl',
  mode: 'acl:mode',
  geo: 'http://www.w3.org/2003/01/geo/wgs84_pos#',
  lat: 'geo:lat',
  lng: 'geo:long',
};

const cacheManagers = [
  { name: 'InMemoryCacheManager', createCache: () => undefined },
  {
    name: 'IndexedDBCacheManager',
    createCache: () => new IndexedDBCacheManager(),
  },
];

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

// FIXME: Fix this tests suite
for (const { name, createCache } of cacheManagers) {
  describe(`store with ${name}`, { testIsolation: false }, function () {
    storeTests.call(this, createCache);
  });
}

function storeTests(
  this: Mocha.Suite,
  createCache: () => IndexedDBCacheManager | undefined,
) {
  const newStore = () => new LdpStore({ cacheManager: createCache() });

  this.beforeAll('visit', () => {
    cy.visit('/examples/e2e/store.html');
    cy.window().then(async (win: any) => {
      if (!createCache()) return;
      // The class of the application window, not the one of the spec
      const lib = await win.eval("import('/dist/store.js')");
      win.sibStore.cache = new lib.IndexedDBCacheManager();
      await win.sibStore.cache.clear();
    });
  });

  it('has prototype', () => {
    cy.window().then((win: any) => {
      // properties
      expect(win.sibStore.cache).to.exist;
      expect(win.sibStore.subscriptionIndex).to.exist;
      expect(win.sibStore.loadingList)
        .to.be.a('Set')
        .and.have.property('size', 0);
      expect(win.sibStore.headers).to.exist;
      // public methods
      expect(win.sibStore.fetchAuthn).to.be.a('function');
      expect(win.sibStore.getData).to.be.a('function');
      expect(win.sibStore.setLocalData).to.be.a('function');
      expect(win.sibStore.get).to.be.a('function');
      expect(win.sibStore.clearCache).to.be.a('function');
      expect(win.sibStore.post).to.be.a('function');
      expect(win.sibStore.put).to.be.a('function');
      expect(win.sibStore.patch).to.be.a('function');
      expect(win.sibStore.delete).to.be.a('function');
      expect(win.sibStore.selectLanguage).to.be.a('function');
      // PubSub
      expect(win.PubSub).to.exist;
    });
  });

  it('save local data', () => {
    cy.window().then(async (win: any) => {
      const store = win.sibStore;
      const customID = 'myCustomID';
      const url = `store://local.${customID}`;

      // Now the context needs to be explicitly defined
      const dataToSave1 = {
        foo: 'bar',
        '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      };
      await store.setLocalData(dataToSave1, url);
      const dataRead1 = await store.getData(url);
      expect(await dataRead1?.foo).eq('bar');
      await store.clearCache(url);
    });
  });

  it('replaces local data', () => {
    cy.intercept('GET', '*/data/list/users.jsonld').as('users');

    cy.window().then(async (win: any) => {
      const store = win.sibStore;
      await store.getData(
        '/examples/data/list/users/user-1.jsonld',
        base_context,
      );
      const dataToSave1 = {
        '@id': '/examples/data/list/users/user-1.jsonld',
        '@type': 'foaf:user',
        username: 'local user',
        '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      };
      await store.setLocalData(
        dataToSave1,
        '/examples/data/list/users/user-1.jsonld',
      );
      const dataRead = await store.get(
        '/examples/data/list/users/user-1.jsonld',
      );
      expect(await dataRead.username).eq('local user');
      expect(await dataRead.email).not.exist;
      await store.clearCache('/examples/data/list/users/user-1.jsonld');
    });
  });

  it('fetches data and cache it', () => {
    cy.intercept('GET', '/examples/data/list/users/users.jsonld', {
      statusCode: 200,
      body: {
        '@id': '/examples/data/list/users/users.jsonld',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': '/examples/data/list/users/user-1.jsonld',
            first_name: 'Test',
            last_name: 'User',
            name: 'Test User',
            username: 'admin',
            email: 'test-user@example.com',
            available: true,
            years_experience: 3,
            skills: {
              '@id': '/examples/data/list/users/user-1-skills.jsonld',
              '@type': 'ldp:Container',
              'ldp:contains': [
                {
                  '@id': '/examples/data/list/skills/skill-2.jsonld',
                },
                {
                  '@id': '/examples/data/list/skills/skill-3.jsonld',
                },
              ],
              permissions: ['view'],
            },
            profile: {
              '@id': '/examples/data/list/profiles/profile-1.jsonld',
            },
            '@type': 'foaf:user',
            permissions: ['view'],
          },
          {
            '@id': '/examples/data/list/users/user-2.jsonld',
            first_name: 'Paris',
            last_name: 'Hilton',
            name: 'Paris Hilton',
            username: 'paris',
            email: 'paris@hilton.hi',
            available: true,
            years_experience: 5,
            skills: {
              '@id': '/examples/data/list/users/user-2-skills.jsonld',
              '@type': 'ldp:Container',
              'ldp:contains': [
                {
                  '@id': '/examples/data/list/skills/skill-1.jsonld',
                },
              ],
              permissions: ['view'],
            },
            profile: {
              '@id': '/examples/data/list/profiles/profile-2.jsonld',
            },
            '@type': 'foaf:user',
            permissions: ['view'],
          },
          {
            '@id': '/examples/data/list/users/user-4.jsonld',
            first_name: 'Pierre',
            last_name: 'DLC',
            name: 'Pierre DLC',
            username: 'pierre',
            email: 'pierredelacroix@happy-dev.fr',
            available: false,
            years_experience: 5,
            skills: {
              '@id': '/examples/data/list/users/user-4-skills.jsonld',
              '@type': 'ldp:Container',
              'ldp:contains': [
                {
                  '@id': '/examples/data/list/skills/skill-1.jsonld',
                },
                {
                  '@id': '/examples/data/list/skills/skill-2.jsonld',
                },
                {
                  '@id': '/examples/data/list/skills/skill-4.jsonld',
                },
              ],
              permissions: ['view'],
            },
            profile: {
              '@id': '/examples/data/list/profiles/profile-4.jsonld',
            },
            '@type': 'foaf:user',
            permissions: ['view'],
          },
          {
            '@id': '/examples/data/list/users/user-3.jsonld',
            first_name: 'Not A',
            last_name: 'Paris Member',
            name: 'Not A Paris Member',
            username: 'not-member-paris',
            email: 'not-a@paris.members',
            available: false,
            years_experience: 7,
            skills: {
              '@id': '/examples/data/list/users/user-3-skills.jsonld',
              '@type': 'ldp:Container',
              'ldp:contains': [],
              permissions: ['view'],
            },
            profile: {
              '@id': '/examples/data/list/profiles/profile-3.jsonld',
            },
            '@type': 'foaf:user',
            permissions: ['view'],
          },
        ],
        permissions: ['view'],
        '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      },
      headers: {
        'content-type': 'application/ld+json',
      },
    }).as('users');

    cy.intercept('GET', '/examples/data/extra-context/user-6.jsonld', {
      statusCode: 200,
      body: {
        '@id': '/examples/data/extra-context/user-6.jsonld',
        first_name: 'Test',
        last_name: 'User',
        username: 'admin',
        email: 'test-user@example.com',
        name: 'Test User',
        profile: {
          '@id': '/examples/data/extra-context/profile-6.jsonld',
          '@context': {
            picture: 'foaf:depiction',
          },
          picture: 'my-avatar.png',
        },
        '@type': 'foaf:user',
        permissions: ['view'],
        '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      },
      headers: {
        'content-type': 'application/ld+json',
      },
    }).as('user-6');

    cy.window().then(async win => {
      const store = win.sibStore;
      await store.getData(
        '/examples/data/list/users/users.jsonld',
        base_context,
      );
    });

    cy.get('@users').its('response.statusCode').should('equal', 200);

    cy.window().then(async (win: Cypress.AUTWindow) => {
      expect(await win.sibStore.cache.length()).to.equals(13);
    });

    cy.window().its('sibStore.loadingList').should('have.property', 'size', 0); // loading list
    cy.window().its('sibStore.subscriptionIndex').should('have.length', 8); // Subscription index

    cy.window().then(async (win: Cypress.AUTWindow) => {
      expect(await win.sibStore.get('/examples/data/list/users/users.jsonld'))
        .to.exist;

      await win.sibStore.getData(
        '/examples/data/extra-context/user-6.jsonld',
        base_context,
      );
      const user = await win.sibStore.get(
        '/examples/data/extra-context/user-6.jsonld',
      );
      const data = await user?.getResourceData();

      expect(data).to.have.property(
        'https://cdn.startinblox.com/owl#email',
        'test-user@example.com',
      ); // @vocab
    });

    cy.window().then(async win => {
      const profile = await win.sibStore.get(
        '/examples/data/extra-context/profile-6.jsonld',
      );
      const data = await profile?.getResourceData();

      expect(data).to.have.property(
        'http://xmlns.com/foaf/0.1/depiction',
        'my-avatar.png',
      ); // nested additionnal context
    });
  });

  it('send xhr requests', () => {
    cy.intercept('PATCH', '/examples/data/list/users/user-1.jsonld', {
      headers: {
        'content-type': 'application/ld+json',
      },
    }).as('patch');

    cy.intercept('PUT', '/examples/data/list/users/user-1.jsonld', {
      headers: {
        'content-type': 'application/ld+json',
      },
    }).as('put');

    cy.intercept('POST', '/examples/data/list/users/users.jsonld', {
      headers: {
        'content-type': 'application/ld+json',
      },
    }).as('post');

    cy.intercept('DELETE', '/examples/data/list/users/user-1.jsonld', {
      headers: {
        'content-type': 'application/ld+json',
      },
    }).as('delete');

    cy.intercept('GET', `${baseUrl}/examples/data/list/users/user-1.jsonld`, {
      statusCode: 200,
      body: {
        '@id': '/examples/data/list/users/user-1.jsonld',
        '@type': 'foaf:user',
        first_name: 'Matthieu',
        last_name: 'Garcia',
        email: 'matthieu@example.com',
      },
      headers: {
        'content-type': 'application/ld+json',
      },
    }).as('get');

    cy.window().then((win: any) => {
      cy.spy(win.sibStore, 'clearCache');
      cy.spy(win.PubSub, 'publish');
    });

    cy.window().then(async win => {
      const store = win.sibStore;
      await store.fetchData('/examples/data/list/users/user-1.jsonld');
    });
    cy.get('@get')
      .its('request.url')
      .should('equal', `${baseUrl}/examples/data/list/users/user-1.jsonld`);

    cy.window()
      .its('sibStore')
      .invoke(
        'patch',
        { first_name: 'Monsieur' },
        '/examples/data/list/users/user-1.jsonld',
      );
    cy.get('@patch')
      .its('request.url')
      .should('equal', `${baseUrl}/examples/data/list/users/user-1.jsonld`);

    cy.window()
      .its('sibStore')
      .invoke(
        'put',
        { first_name: 'Monsieur' },
        '/examples/data/list/users/user-1.jsonld',
      );
    cy.get('@put')
      .its('request.url')
      .should('equal', `${baseUrl}/examples/data/list/users/user-1.jsonld`);

    cy.window()
      .its('sibStore')
      .invoke(
        'post',
        { first_name: 'Monsieur' },
        '/examples/data/list/users/users.jsonld',
      );
    cy.get('@post')
      .its('request.url')
      .should('equal', `${baseUrl}/examples/data/list/users/users.jsonld`);

    cy.window().then((win: any) => win.PubSub.publish.resetHistory());
    cy.window()
      .its('sibStore')
      .invoke('delete', '/examples/data/list/users/user-1.jsonld');
    cy.get('@delete')
      .its('request.url')
      .should('equal', `${baseUrl}/examples/data/list/users/user-1.jsonld`);

    // delete() does not wait for the refresh it starts: wait for its
    // notification, so that it does not change the cache during the next tests
    cy.window().its('PubSub.publish').should('have.been.called');
    cy.window().then((win: any) => {
      expect(win.sibStore.clearCache).to.be.called;
      expect(win.PubSub.publish).to.be.called;
    });
  });

  it('expands id', () => {
    cy.window()
      .its('sibStore')
      .invoke('_getExpandedId', 'user:1/', {
        user: 'https://ldp-server.test/users/',
      })
      .should('equal', 'https://ldp-server.test/users/1/');

    cy.window()
      .its('sibStore')
      .invoke('_getExpandedId', 'user:1/', {})
      .should('equal', 'user:1/');

    cy.window()
      .its('sibStore')
      .invoke('_getExpandedId', 'user:1/', null)
      .should('equal', 'user:1/');
  });

  it('clears cache', () => {
    cy.window().then(async (win: Cypress.AUTWindow) => {
      expect(await win.sibStore.cache.length()).to.equals(15);

      expect(await win.sibStore.get('/examples/data/list/users/user-1.jsonld'))
        .to.exist;

      await win.sibStore.clearCache('/examples/data/list/users/user-1.jsonld');
      expect(await win.sibStore.cache.length()).to.equals(14);

      await win.sibStore.clearCache('/examples/data/list/users/user-1.jsonld');
      expect(await win.sibStore.get('/examples/data/list/users/user-1.jsonld'))
        .to.not.exist;

      await win.sibStore.clearCache('wrong-id.jsonld');
      expect(await win.sibStore.cache.length()).to.equals(14);
    });
  });

  it('subscribes resource', () => {
    cy.window()
      .its('sibStore')
      .invoke(
        'subscribeResourceTo',
        'ldp-server.test/circles/',
        'ldp-server.test/circles/1/',
      );

    cy.window().then((win: any) => {
      expect(win.sibStore.subscriptionIndex).to.have.length(9);
      expect(win.sibStore.subscriptionIndex.get('ldp-server.test/circles/1/'))
        .to.have.length(1)
        .and.to.have.members(['ldp-server.test/circles/']);
    });

    cy.window()
      .its('sibStore')
      .invoke(
        'subscribeResourceTo',
        'ldp-server.test/users/matthieu/',
        'ldp-server.test/circles/1/',
      );

    cy.window().then((win: any) => {
      expect(win.sibStore.subscriptionIndex).to.have.length(9);
      expect(win.sibStore.subscriptionIndex.get('ldp-server.test/circles/1/'))
        .to.have.length(2)
        .and.to.have.members([
          'ldp-server.test/circles/',
          'ldp-server.test/users/matthieu/',
        ]);
    });
  });

  it('subscribes virtual container', () => {
    cy.window()
      .its('sibStore')
      .invoke(
        'subscribeVirtualContainerTo',
        'ldp-server.test/circles/joinable',
        'ldp-server.test/circles/1/members',
      );

    cy.window().then((win: any) => {
      expect(win.sibStore.subscriptionVirtualContainersIndex).to.have.length(1);
      expect(
        win.sibStore.subscriptionVirtualContainersIndex.get(
          'ldp-server.test/circles/1/members',
        ),
      )
        .to.have.length(1)
        .and.to.have.members(['ldp-server.test/circles/joinable']);
    });

    cy.window()
      .its('sibStore')
      .invoke(
        'subscribeVirtualContainerTo',
        'ldp-server.test/users/matthieu/circles',
        'ldp-server.test/circles/1/members',
      );

    cy.window().then((win: any) => {
      expect(win.sibStore.subscriptionVirtualContainersIndex).to.have.length(1);
      expect(
        win.sibStore.subscriptionVirtualContainersIndex.get(
          'ldp-server.test/circles/1/members',
        ),
      )
        .to.have.length(2)
        .and.to.have.members([
          'ldp-server.test/users/matthieu/circles',
          'ldp-server.test/circles/joinable',
        ]);
    });

    cy.window()
      .its('sibStore')
      .invoke(
        'subscribeVirtualContainerTo',
        'ldp-server.test/circles/joinable',
        'ldp-server.test/circles/1/members',
      );

    cy.window().then((win: any) => {
      expect(win.sibStore.subscriptionVirtualContainersIndex).to.have.length(1);
      expect(
        win.sibStore.subscriptionVirtualContainersIndex.get(
          'ldp-server.test/circles/1/members',
        ),
      )
        .to.have.length(2)
        .and.to.have.members([
          'ldp-server.test/users/matthieu/circles',
          'ldp-server.test/circles/joinable',
        ]);
    });
  });

  it('gets absolute iri', () => {
    cy.window()
      .its('sibStore')
      .invoke(
        '_getAbsoluteIri',
        '/examples/data/list/users/users.jsonld',
        base_context,
        '',
      )
      .should('equal', `${baseUrl}/examples/data/list/users/users.jsonld`);

    cy.window()
      .its('sibStore')
      .invoke(
        '_getAbsoluteIri',
        'user-1.jsonld',
        base_context,
        '/examples/data/list/users/users.jsonld',
      )
      .should('equal', `${baseUrl}/examples/data/list/users/user-1.jsonld`);

    cy.window()
      .its('sibStore')
      .invoke(
        '_getAbsoluteIri',
        'https://ldp-server.test/circles/',
        base_context,
        '',
      )
      .should('equal', 'https://ldp-server.test/circles/');
  });

  it('getNestedResources', () => {
    cy.window().then(async (win: any) => {
      const store = win.sibStore;
      await store.cache.clear();
      cy.spy(store, 'fetchData');
      await store.getData(
        '/examples/data/list/users/user-1.jsonld',
        base_context,
      );

      const resource = {
        '@id': '/examples/data/list/users/user-1.jsonld',
        name: 'Test User',
        available: true,
        skills: {
          '@id': '/examples/data/list/users/user-1-skills.jsonld',
          '@type': 'ldp:Container',
          'ldp:contains': [
            {
              '@id': '/examples/data/list/skills/skill-2.jsonld',
            },
            {
              '@id': '/examples/data/list/skills/skill-3.jsonld',
            },
          ],
        },
        profile: {
          '@id': '/examples/data/list/profiles/profile-1.jsonld',
        },
        '@type': 'foaf:user',
      };
      const nestedResources = await store.getNestedResources(
        resource,
        '/examples/data/list/users/user-1.jsonld',
      );
      expect(nestedResources).to.deep.equal([
        '/examples/data/list/users/user-1-skills.jsonld',
        '/examples/data/list/profiles/profile-1.jsonld',
      ]);
      expect(store.fetchData).to.be.calledOnce;
    });
  });

  it('refreshResources keeps cache size unchanged (isolated cache)', () => {
    cy.window().then(() => {
      const testStore = newStore();

      const rel1 = '/examples/data/list/users/user-1.jsonld';
      const rel2 = '/examples/data/list/users/users.jsonld';

      cy.intercept('GET', '**/examples/data/list/users/user-1.jsonld', {
        statusCode: 200,
        headers: { 'content-type': 'application/ld+json' },
        body: {
          '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
          '@id': rel1,
          '@type': 'ldp:Container',
          'ldp:contains': [],
        },
      }).as('res1');

      cy.intercept('GET', '**/examples/data/list/users/users.jsonld', {
        statusCode: 200,
        headers: { 'content-type': 'application/ld+json' },
        body: {
          '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
          '@id': rel2,
          '@type': 'ldp:Container',
          'ldp:contains': [],
        },
      }).as('res2');

      cy.wrap(null).then(async () => {
        await testStore.getData(rel1, {}, '', undefined, true);
        await testStore.getData(rel2, {}, '', undefined, true);
      });

      cy.wait(['@res1', '@res2']);

      cy.wrap(null).then(async () => {
        const beforeSize = (await testStore.cache.length?.()) ?? 0;

        cy.spy(testStore, 'clearCache').as('clearCacheSpy');
        cy.spy(testStore, 'getData').as('getDataSpy');
        cy.spy(testStore, 'fetchData').as('fetchDataSpy');

        await testStore.refreshResources([rel1, rel2]);

        const afterSize = (await testStore.cache.length?.()) ?? 0;
        expect(afterSize, 'cache size must remain the same').to.equal(
          beforeSize,
        );

        expect(await testStore.cache.has(rel1)).to.equal(true);
        expect(await testStore.cache.has(rel2)).to.equal(true);
      });

      cy.get('@clearCacheSpy')
        .should('have.been.calledWith', rel1)
        .and('have.been.calledWith', rel2)
        .its('callCount')
        .should('eq', 2);

      cy.get('@getDataSpy')
        .should('have.been.calledWith', rel1)
        .and('have.been.calledWith', rel2)
        .its('callCount')
        .should('eq', 2);

      cy.get('@fetchDataSpy')
        .should('have.been.calledWith', rel1)
        .and('have.been.calledWith', rel2)
        .its('callCount')
        .should('eq', 2);
    });
  });

  it('notifyResources', () => {
    cy.window().then(async (win: any) => {
      const store = win.sibStore;
      cy.spy(win.PubSub, 'publish');
      await store.notifyResources([
        '/examples/data/list/users/user-1.jsonld',
        '/examples/data/list/users/users.jsonld',
      ]);
      expect(win.PubSub.publish).to.be.calledTwice;
    });
  });

  describe('getData always settles', () => {
    const SETTLE_TIMEOUT = 3000;

    type ResourceReadyDetail = {
      id?: string;
      resource?: unknown;
      fetchedResource?: unknown;
    };

    // Never wait forever: a promise that does not settle fails the assertion
    const settleWithin = (promise: Promise<unknown>) =>
      Promise.race([
        promise.then(value => ({ settled: true, value })),
        new Promise<{ settled: boolean; value: unknown }>(resolve =>
          setTimeout(
            () => resolve({ settled: false, value: undefined }),
            SETTLE_TIMEOUT,
          ),
        ),
      ]);

    const recordResourceReady = (id: string) => {
      const details: ResourceReadyDetail[] = [];
      const handler = (event: Event) => {
        const detail = (event as CustomEvent).detail;
        if (detail?.id === id) details.push(detail);
      };
      document.addEventListener('resourceReady', handler);
      return {
        details,
        stop: () => document.removeEventListener('resourceReady', handler),
      };
    };

    const resourceBody = (id: string) => ({
      '@id': id,
      '@type': 'foaf:Person',
      'sib:username': 'test-user',
      '@context': {
        foaf: 'http://xmlns.com/foaf/0.1/',
        sib: 'https://cdn.startinblox.com/owl#',
      },
    });

    const resourceWithInvalidContext = (id: string) => ({
      ...resourceBody(id),
      '@context': { name: 42 }, // a term value must be a string or an object
    });

    it('resolves with null when caching fails', () => {
      cy.wrap(null).then(async () => {
        const store = newStore();
        const id = '/examples/data/getdata-settles/caching-fails.jsonld';
        let fetches = 0;
        store.fetchData = () => {
          fetches++;
          return Promise.resolve(resourceBody(id));
        };
        store.cache.linkUrlWithId = () =>
          Promise.reject(new Error('cache write failure'));

        const recorder = recordResourceReady(id);
        const result = await settleWithin(store.getData(id, {}));
        recorder.stop();

        expect(result.settled, 'getData must settle').to.equal(true);
        expect(result.value).to.equal(null);
        expect(fetches).to.equal(1);
        expect(store.loadingList.has(id)).to.equal(false);
        expect(recorder.details).to.have.length(1);
        expect(recorder.details[0].resource).to.equal(null);
        expect(recorder.details[0].fetchedResource).to.equal(null);
      });
    });

    it('fetches the resource when the first cache check throws', () => {
      cy.wrap(null).then(async () => {
        const store = newStore();
        const id = '/examples/data/getdata-settles/cache-check-throws.jsonld';
        let fetches = 0;
        store.fetchData = () => {
          fetches++;
          return Promise.resolve(resourceBody(id));
        };
        store.cache.has = () => Promise.reject(new Error('cache read failure'));

        const result = await settleWithin(store.getData(id, {}));

        expect(result.settled, 'getData must settle').to.equal(true);
        expect(result.value, 'the fetched resource').to.not.equal(null);
        expect(fetches).to.equal(1);
        expect(store.loadingList.size).to.equal(0);
      });
    });

    it('resolves with null when the resource has an invalid @context', () => {
      cy.wrap(null).then(async () => {
        const store = newStore();
        const id = '/examples/data/getdata-settles/invalid-context.jsonld';
        let fetches = 0;
        store.fetchData = () => {
          fetches++;
          return Promise.resolve(resourceWithInvalidContext(id));
        };

        const recorder = recordResourceReady(id);
        const result = await settleWithin(store.getData(id, {}));
        recorder.stop();

        expect(result.settled, 'getData must settle').to.equal(true);
        expect(result.value).to.equal(null);
        expect(fetches).to.equal(1);
        expect(store.loadingList.has(id)).to.equal(false);
        expect(recorder.details).to.have.length(1);
        expect(recorder.details[0].resource).to.equal(null);
      });
    });

    it('settles every simultaneous caller with null when it fails', () => {
      cy.wrap(null).then(async () => {
        const store = newStore();
        const id = '/examples/data/getdata-settles/simultaneous.jsonld';
        let fetches = 0;
        store.fetchData = () => {
          fetches++;
          return Promise.resolve(resourceWithInvalidContext(id));
        };

        const results = await Promise.all([
          settleWithin(store.getData(id, {})),
          settleWithin(store.getData(id, {})),
          settleWithin(store.getData(id, {})),
        ]);

        for (const result of results) {
          expect(result.settled, 'every caller must settle').to.equal(true);
          expect(result.value).to.equal(null);
        }
        expect(fetches, 'a single request for all the callers').to.equal(1);
        expect(store.loadingList.has(id)).to.equal(false);
      });
    });

    it('succeeds on a later call after a failure', () => {
      cy.wrap(null).then(async () => {
        const store = newStore();
        const id = '/examples/data/getdata-settles/later-call.jsonld';
        let fetches = 0;
        store.fetchData = () => {
          fetches++;
          return Promise.resolve(
            fetches === 1 ? resourceWithInvalidContext(id) : resourceBody(id),
          );
        };

        const failed = await settleWithin(store.getData(id, {}));
        expect(failed.settled, 'the failing call must settle').to.equal(true);
        expect(failed.value).to.equal(null);
        expect(store.loadingList.has(id)).to.equal(false);

        const succeeded = await settleWithin(store.getData(id, {}));
        expect(succeeded.settled, 'a later call must settle').to.equal(true);
        expect(succeeded.value, 'the fetched resource').to.not.equal(null);
        expect(fetches).to.equal(2);
        expect(store.loadingList.size).to.equal(0);
      });
    });
  });

  it('refreshResource and localData', () => {
    cy.window().then(async (win: any) => {
      const store = win.sibStore;
      await store.setLocalData(
        {
          '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
          '@id': 'store://local.2',
          name: 'ok',
        },
        'store://local.2',
      );

      await store.setLocalData(
        {
          '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
          '@id': 'store://local.1',
          ref: { '@id': 'store://local.2' },
        },
        'store://local.1',
      );

      cy.wait(100).then(async () => {
        const resource = await store.get('store://local.2');
        expect(resource).to.exist;
        const name = await resource.name;
        expect(name).to.equal('ok');
      });
    });
  });
}

describe('LdpStore with a persistent cache', () => {
  const newStore = () =>
    new LdpStore({ cacheManager: new IndexedDBCacheManager() });
  const context = {
    '@vocab': 'https://cdn.startinblox.com/owl#',
    ldp: 'http://www.w3.org/ns/ldp#',
  };
  const id = '/examples/data/persistent/resource.jsonld';

  const respondWith = (body: object) =>
    cy
      .intercept('GET', `**${id}`, {
        body: { '@context': context, '@id': id, ...body },
        headers: { 'content-type': 'application/ld+json' },
      })
      .as('resource');

  beforeEach(async () => {
    await new IndexedDBCacheManager().clear();
  });

  it('sends one request, also with a new store instance', () => {
    respondWith({ username: 'admin' });
    cy.wrap(null).then(async () => {
      const store = newStore();
      for (const current of [store, store, newStore()]) {
        const resource: any = await current.getData(id, context);
        expect(await resource.username).to.equal('admin');
        expect(resource.isFullResource()).to.equal(true);
        expect(resource.isContainer()).to.equal(false);
      }
    });
    cy.get('@resource.all').should('have.length', 1);
  });

  it('saves the merged resource', () => {
    respondWith({ username: 'admin' });
    cy.wrap(null).then(async () => {
      const store = newStore();
      await store.getData(id, context);
      await store.getData(id, context, '', {
        '@context': context,
        '@id': id,
        email: 'a@b.c',
      });

      const resource: any = await newStore().get(id);
      expect(await resource.username).to.equal('admin');
      expect(await resource.email).to.equal('a@b.c');
    });
  });

  it('gives the fetched data to a proxy of an incomplete resource', () => {
    respondWith({ username: 'admin' });
    cy.wrap(null).then(async () => {
      const store = newStore();
      await store.getData('store://local.parent', context, '', {
        '@context': context,
        '@type': 'http://www.w3.org/ns/ldp#Container',
        'http://www.w3.org/ns/ldp#contains': [{ '@id': id }],
      });
      const parent: any = await store.get('store://local.parent');
      const [child] = await parent['ldp:contains'];
      expect(child.isFullResource()).to.equal(false);
      // The proxy fetches through the default store, share the cache with it
      const defaultStore = StoreService.getInstance();
      const defaultCache = defaultStore.cache;
      defaultStore.cache = store.cache;
      try {
        expect(await child.username).to.equal('admin');
      } finally {
        defaultStore.cache = defaultCache;
      }
    });
  });
});

describe('LdpStore with an expiring persistent cache', () => {
  const context = {
    '@vocab': 'https://cdn.startinblox.com/owl#',
    ldp: 'http://www.w3.org/ns/ldp#',
  };
  const databaseName = 'LdpStoreExpiryDB';
  const newStore = (maxAge?: number) =>
    new LdpStore({
      cacheManager: new IndexedDBCacheManager({ databaseName, maxAge }),
    });

  beforeEach(async () => {
    await new IndexedDBCacheManager({ databaseName }).clearOnLogout();
  });

  it('tells a fresh, a stale and a missing resource apart', () => {
    const id = '/examples/data/persistent/expiry.jsonld';
    cy.intercept('GET', `**${id}`, {
      body: { '@context': context, '@id': id, username: 'admin' },
      headers: { 'content-type': 'application/ld+json' },
    }).as('resource');

    cy.wrap(null).then(async () => {
      const store = newStore();
      expect(await store.getCacheStatus(id)).to.equal('missing');

      await store.getData(id, context);
      expect(await store.getCacheStatus(id)).to.equal('fresh');

      // The same database, read with a maximum age of zero: what was saved
      // before is expired
      await new Promise(resolve => setTimeout(resolve, 5));
      expect(await newStore(0).getCacheStatus(id)).to.equal('stale');
    });

    cy.get('@resource.all').should('have.length', 1);
  });

  it('fetches a stale resource again instead of serving it', () => {
    const id = '/examples/data/persistent/stale.jsonld';
    let body: object = { username: 'admin', email: 'a@b.c' };
    cy.intercept('GET', `**${id}`, req => {
      req.reply({
        body: { '@context': context, '@id': id, ...body },
        headers: { 'content-type': 'application/ld+json' },
      });
    }).as('resource');

    cy.wrap(null).then(async () => {
      const store = newStore();
      const first: any = await store.getData(id, context);
      expect(await first.email).to.equal('a@b.c');

      // The email is gone from the server, and the cached resource expired
      body = { username: 'admin' };
      await new Promise(resolve => setTimeout(resolve, 5));

      const second: any = await newStore(0).getData(id, context);
      expect(await second.username).to.equal('admin');
      // The expired resource must not be merged into the fetched one
      expect(await second.email).to.be.undefined;
    });

    cy.get('@resource.all').should('have.length', 2);
  });

  it('keeps the age of old data when partial data is merged', () => {
    const userId = '/examples/data/persistent/partial-user.jsonld';
    const listId = '/examples/data/persistent/partial-list.jsonld';

    cy.intercept('GET', `**${userId}`, {
      body: {
        '@context': context,
        '@id': userId,
        name: 'Old name',
        nick: 'old nick',
      },
      headers: { 'content-type': 'application/ld+json' },
    }).as('user');

    // A list which only references the user with a part of its properties
    cy.intercept('GET', `**${listId}`, {
      body: {
        '@context': context,
        '@id': listId,
        '@type': 'ldp:Container',
        'ldp:contains': [{ '@id': userId, nick: 'new nick' }],
      },
      headers: { 'content-type': 'application/ld+json' },
    }).as('list');

    cy.wrap(null).then(async () => {
      const store = newStore(1500);
      await store.getData(userId, context);
      expect(await store.getCacheStatus(userId)).to.equal('fresh');

      // One second later, the list merges partial data into the cached user
      await new Promise(resolve => setTimeout(resolve, 1000));
      await store.getData(listId, context);

      // The item of the list must not become fresh again
      await new Promise(resolve => setTimeout(resolve, 1000));
      expect(await store.getCacheStatus(userId)).to.equal('stale');

      const user: any = await store.get(userId);
      expect(await user.name).to.equal('Old name');
      expect(await user.nick).to.equal('new nick');
    });

    cy.get('@user.all').should('have.length', 1);
    cy.get('@list.all').should('have.length', 1);
  });
});

describe('LdpStore with a persistent cache which cannot write', () => {
  const context = {
    '@vocab': 'https://cdn.startinblox.com/owl#',
    ldp: 'http://www.w3.org/ns/ldp#',
  };
  const databaseName = 'LdpStoreWriteFailsDB';
  const id = '/examples/data/persistent/write-fails.jsonld';
  const newStore = () =>
    new LdpStore({
      cacheManager: new IndexedDBCacheManager({ databaseName }),
    });

  const respondWith = (body: object) =>
    cy
      .intercept('GET', `**${id}`, {
        body: { '@context': context, '@id': id, ...body },
        headers: { 'content-type': 'application/ld+json' },
      })
      .as('resource');

  beforeEach(async () => {
    await new IndexedDBCacheManager({ databaseName }).clearOnLogout();
  });

  it('returns the data it downloaded, and warns once', () => {
    respondWith({ username: 'admin' });

    cy.wrap(null).then(async () => {
      const store = newStore();
      const warnings: any[][] = [];
      const originalWarn = console.warn;
      console.warn = (...args: any[]) => {
        warnings.push(args);
      };
      const restoreWrites = failWrites();

      try {
        const resource: any = await store.getData(id, context);
        expect(resource, 'the downloaded resource').to.not.equal(null);
        expect(await resource.username).to.equal('admin');
        expect(resource.isFullResource()).to.equal(true);

        // The resource kept in memory is served without downloading it again
        const again: any = await store.getData(id, context);
        expect(await again.username).to.equal('admin');

        expect(await store.get(id)).to.not.equal(null);
        expect(await store.cache.has(id)).to.be.true;
        expect(await store.getCacheStatus(id)).to.equal('fresh');
      } finally {
        restoreWrites();
        console.warn = originalWarn;
      }

      expect(warnings).to.have.length(1);
    });

    cy.get('@resource.all').should('have.length', 1);
  });

  it('deletes and clears the resource it kept in memory', () => {
    respondWith({ username: 'admin' });

    cy.wrap(null).then(async () => {
      const store = newStore();
      const restoreWrites = failWrites();
      try {
        await store.getData(id, context);
      } finally {
        restoreWrites();
      }
      expect(await store.cache.has(id)).to.be.true;

      expect(await store.cache.delete(id)).to.be.true;
      expect(await store.cache.has(id)).to.be.false;
      expect(await store.get(id)).to.equal(null);
      expect(await store.getCacheStatus(id)).to.equal('missing');

      const restoreAgain = failWrites();
      try {
        await store.getData(id, context);
      } finally {
        restoreAgain();
      }
      expect(await store.cache.has(id)).to.be.true;

      await store.cache.clear();
      expect(await store.cache.has(id)).to.be.false;
      expect(await store.get(id)).to.equal(null);
      expect(await store.getCacheStatus(id)).to.equal('missing');
    });
  });

  it('writes the resource again when the cache accepts writes', () => {
    respondWith({ username: 'admin' });

    cy.wrap(null).then(async () => {
      const store = newStore();
      const restoreWrites = failWrites();
      let kept: any;
      try {
        kept = await store.getData(id, context);
      } finally {
        restoreWrites();
      }
      expect(kept, 'the resource kept in memory').to.not.equal(null);

      // The cache is writable again: the next fetch saves the resource
      const resource: any = await store.getData(
        id,
        context,
        '',
        undefined,
        true,
      );
      expect(await resource.username).to.equal('admin');

      // A store which did not load the resource reads it from the database
      const cached: any = await newStore().get(id);
      expect(cached).to.not.equal(null);
      expect(await cached.username).to.equal('admin');
    });

    cy.get('@resource.all').should('have.length', 2);
  });
});

describe('choosing the cache of the default store with the built package', () => {
  const databaseName = 'StoreServiceInitDB';
  const context = {
    '@vocab': 'https://cdn.startinblox.com/owl#',
    ldp: 'http://www.w3.org/ns/ldp#',
  };
  const id = '/examples/data/persistent/store-service-init.jsonld';

  beforeEach(async () => {
    await new IndexedDBCacheManager({ databaseName }).clearOnLogout();
  });

  /** Both entries of the built package, loaded in the window of the application. */
  const loadPackage = async (win: any) => {
    await win.eval("import('/dist/index.js')");
    return win.eval("import('/dist/store.js')");
  };

  /** Warnings of the application window while the callback runs. */
  const warningsOf = (win: any, run: () => void) => {
    const warnings: string[] = [];
    const original = win.console.warn;
    win.console.warn = (...args: any[]) => warnings.push(args.join(' '));
    try {
      run();
    } finally {
      win.console.warn = original;
    }
    return warnings;
  };

  it('applies the cache given to init before any data is requested', () => {
    cy.intercept('GET', `**${id}`, {
      body: { '@context': context, '@id': id, username: 'admin' },
      headers: { 'content-type': 'application/ld+json' },
    }).as('resource');

    cy.visit('/examples/e2e/store.html');

    cy.window().then(async (win: any) => {
      const {
        StoreService,
        StoreType,
        IndexedDBCacheManager: Cache,
      } = await loadPackage(win);

      const warnings = warningsOf(win, () =>
        StoreService.init({
          type: StoreType.LDP,
          options: { cacheManager: new Cache({ databaseName }) },
        }),
      );

      const store = StoreService.getInstance();
      expect(store).to.equal(win.sibStore);
      expect(store.cache.constructor.name).to.equal('IndexedDBCacheManager');
      expect(warnings).to.have.length(0);

      // The data requested afterwards is saved in the chosen cache
      const resource: any = await store.getData(id, context);
      expect(await resource.username).to.equal('admin');
      expect(await new IndexedDBCacheManager({ databaseName }).has(id)).to.be
        .true;
    });

    cy.get('@resource.all').should('have.length', 1);
  });

  it('warns instead of replacing the cache of a store which loaded data', () => {
    cy.intercept('GET', `**${id}`, {
      body: { '@context': context, '@id': id, username: 'admin' },
      headers: { 'content-type': 'application/ld+json' },
    }).as('resource');

    cy.visit('/examples/e2e/store.html');

    cy.window().then(async (win: any) => {
      const {
        StoreService,
        StoreType,
        IndexedDBCacheManager: Cache,
      } = await loadPackage(win);
      const store = StoreService.getInstance();

      // The application requested data before calling init
      await store.getData(id, context);

      const warnings = warningsOf(win, () =>
        StoreService.init({
          type: StoreType.LDP,
          options: { cacheManager: new Cache({ databaseName }) },
        }),
      );

      expect(store.cache.constructor.name).to.equal('InMemoryCacheManager');
      // Nothing which was loaded is lost
      expect(await store.get(id)).to.not.equal(null);
      expect(warnings).to.have.length(1);
      expect(warnings[0]).to.contain('did not apply cacheManager');
    });

    cy.get('@resource.all').should('have.length', 1);
  });

  it('keeps the in-memory cache when init is never called', () => {
    cy.visit('/examples/e2e/store.html');

    cy.window().then(async (win: any) => {
      await loadPackage(win);
      expect(win.sibStore.cache.constructor.name).to.equal(
        'InMemoryCacheManager',
      );
    });
  });
});

describe('LdpStore with a persistent cache, after a reload', () => {
  const context = {
    '@vocab': 'https://cdn.startinblox.com/owl#',
    ldp: 'http://www.w3.org/ns/ldp#',
  };
  const databaseName = 'LdpStoreReloadDB';
  const root = `${baseUrl}/examples/data/reload`;
  const containerId = `${root}/items/`;
  const virtualId = `${root}/virtual/`;
  const itemId = (n: number) => `${root}/items/${n}/`;
  const newStore = () =>
    new LdpStore({
      cacheManager: new IndexedDBCacheManager({ databaseName }),
    });

  /** Items of the fake server: both containers list all of them. */
  let items: Map<string, string>;

  const reply = (req: any, body: object) =>
    req.reply({
      body: { '@context': context, ...body },
      headers: { 'content-type': 'application/ld+json' },
    });

  const containerBody = (id: string) => ({
    '@id': id,
    '@type': 'ldp:Container',
    // Changes with any item, like a computed property of a virtual container
    summary: [...items.values()].join(', '),
    'ldp:contains': [...items.keys()].map(item => ({ '@id': item })),
  });

  beforeEach(async () => {
    await new IndexedDBCacheManager({ databaseName }).clearOnLogout();
  });

  beforeEach(() => {
    items = new Map([
      [itemId(1), 'one'],
      [itemId(2), 'two'],
    ]);

    cy.intercept({ url: `${root}/**` }, req => {
      const id = req.url;
      if (req.method === 'DELETE') {
        items.delete(id);
        req.reply({ statusCode: 204 });
      } else if (req.method === 'PATCH') {
        items.set(id, req.body.name);
        req.reply({ statusCode: 204 });
      } else if (req.method === 'POST') {
        items.set(itemId(3), req.body.name);
        req.reply({ statusCode: 201, headers: { Location: itemId(3) } });
      } else if (id === containerId || id === virtualId) {
        reply(req, containerBody(id));
      } else {
        reply(req, { '@id': id, name: items.get(id) });
      }
    });

    // Load the containers with a first store instance
    cy.wrap(null).then(async () => {
      const store = newStore();
      await store.getData(containerId, context);
      await store.getData(virtualId, context);
      for (const id of [containerId, ...items.keys()])
        store.subscribeVirtualContainerTo(virtualId, id);
    });

    cy.spy(PubSub, 'publish').as('publish');
  });

  const expectNotified = () => {
    cy.get('@publish').should('have.been.calledWith', containerId);
    cy.get('@publish').should('have.been.calledWith', virtualId);
  };

  const expectContent = async (
    store: LdpStore,
    id: string,
    expected: number[],
    summary: string,
  ) => {
    const data = ((await store.get(id)) as any).getResourceData();
    const children = [data['http://www.w3.org/ns/ldp#contains']].flat();
    expect(children.map(child => child['@id'])).to.have.members(
      expected.map(itemId),
    );
    expect(data['https://cdn.startinblox.com/owl#summary']).to.equal(summary);
  };

  it('updates the containers when an item is edited', () => {
    let store: LdpStore;
    cy.wrap(null).then(async () => {
      store = newStore();
      await store.patch(
        { '@context': context, '@id': itemId(1), name: 'edited' },
        itemId(1),
      );
    });
    expectNotified();
    cy.wrap(null).then(async () => {
      // The virtual container is fetched again, the container only notified
      await expectContent(store, virtualId, [1, 2], 'edited, two');
      await expectContent(store, containerId, [1, 2], 'one, two');
      const item: any = await store.get(itemId(1));
      expect(await item.name).to.equal('edited');
    });
  });

  it('updates the containers when an item is created', () => {
    let store: LdpStore;
    cy.wrap(null).then(async () => {
      store = newStore();
      await store.post({ '@context': context, name: 'three' }, containerId);
    });
    expectNotified();
    cy.wrap(null).then(async () => {
      const summary = 'one, two, three';
      await expectContent(store, containerId, [1, 2, 3], summary);
      await expectContent(store, virtualId, [1, 2, 3], summary);
    });
  });

  it('updates the containers when an item is deleted', () => {
    let store: LdpStore;
    cy.wrap(null).then(async () => {
      store = newStore();
      await store.delete(itemId(1));
    });
    expectNotified();
    cy.wrap(null).then(async () => {
      await expectContent(store, containerId, [2], 'two');
      await expectContent(store, virtualId, [2], 'two');
    });
  });

  it('keeps a link added one at a time', () => {
    cy.wrap(null).then(async () => {
      const parentId = `${root}/parent/`;
      const store = newStore();
      await store.getData(parentId, context, '', {
        '@context': context,
        '@id': parentId,
        name: 'parent',
      });
      store.subscribeResourceTo(containerId, parentId);
      await newStore().delete(parentId);
    });
    cy.get('@publish').should('have.been.calledWith', containerId);
  });
});
