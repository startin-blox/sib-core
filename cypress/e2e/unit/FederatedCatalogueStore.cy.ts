import {
  FederatedCatalogueStore,
  FederatedCatalogueStoreAdapter,
} from '../../../src/libs/store/impl/federated-catalogue/FederatedCatalogueStore.ts';
import {
  type StoreConfig,
  StoreType,
} from '../../../src/libs/store/shared/types.ts';

describe('FederatedCatalogueStore', () => {
  let store: FederatedCatalogueStore;

  const mockConfig: StoreConfig = {
    type: StoreType.FederatedCatalogue,
    endpoint: 'https://api.example.com',
    temsServiceBase: 'https://tems.example.com/services/',
    temsCategoryBase: 'https://tems.example.com/categories/',
    temsImageBase: 'https://tems.example.com/images/',
    temsProviderBase: 'https://tems.example.com/providers/',
  };

  describe('Constructor', () => {
    it('creates with valid config', () => {
      expect(() => new FederatedCatalogueStore(mockConfig)).to.not.throw();
    });

    it('throws when endpoint is missing', () => {
      const cfg = { ...mockConfig } as any;
      cfg.endpoint = undefined;
      expect(() => new FederatedCatalogueStore(cfg)).to.throw(
        'Missing required `endpoint` in StoreConfig for FederatedCatalogueStore',
      );
    });

    it('initializes cache (InMemoryCacheManager)', () => {
      const s = new FederatedCatalogueStore(mockConfig);
      expect(s.cache).to.exist;
      expect(s.cache.constructor.name).to.equal('InMemoryCacheManager');
    });
  });

  describe('initLocalDataSourceContainer', () => {
    it('creates local container with deterministic ID and caches it', async () => {
      store = new FederatedCatalogueStore(mockConfig);
      const container = await store.initLocalDataSourceContainer();

      expect(container).to.have.property(
        '@context',
        'https://cdn.startinblox.com/owl/context.jsonld',
      );
      expect(container).to.have.property('@type', 'ldp:Container');
      expect(container['@id']).to.match(
        /^store:\/\/local\.fc-[a-z0-9]+-default\/$/i,
      );
      expect(container)
        .to.have.property('ldp:contains')
        .that.is.an('array')
        .with.length(0);
      expect(container).to.have.property('permissions').deep.equal(['view']);

      const fromCache = await store.get(container['@id']);
      expect(fromCache).to.deep.equal(container);
    });

    it('produces different IDs for different container types', async () => {
      store = new FederatedCatalogueStore(mockConfig);
      const c1 = await store.initLocalDataSourceContainer('default');
      const c2 = await store.initLocalDataSourceContainer('custom');
      expect(c1['@id']).to.not.equal(c2['@id']);
    });
  });

  describe('Cache operations', () => {
    beforeEach(() => {
      store = new FederatedCatalogueStore(mockConfig);
    });

    it('get returns cached resource', async () => {
      const r = { '@id': 'test-id', name: 'Test' };
      await store.cache.set('test-id', r);
      expect(await store.get('test-id')).to.deep.equal(r);
    });

    it('get returns null when not found', async () => {
      expect(await store.get('nope')).to.be.null;
    });

    it('get handles cache.get error gracefully', async () => {
      cy.stub(store.cache, 'get').throws(new Error('Cache error'));
      const result = await store.get('boom');
      expect(result).to.be.null;
    });

    it('clearCache removes existing key', async () => {
      await store.cache.set('x', { '@id': 'x' });
      await store.clearCache('x');
      expect(await store.get('x')).to.be.null;
    });

    it('clearCache is safe for non-existent key', async () => {
      const hasStub = cy.stub(store.cache, 'has').resolves(false);
      const delStub = cy.stub(store.cache, 'delete').resolves();
      const lengthBefore = store.cache.length();

      cy.wrap(store.clearCache('missing')).then(() => {
        expect(hasStub).to.have.been.calledOnceWith('missing');
        expect(delStub).to.not.have.been.called;
        const lengthAfter = store.cache.length();
        expect(lengthBefore).to.be.equal(lengthAfter);
      });
    });
  });

  describe('Local data operations', () => {
    beforeEach(() => {
      store = new FederatedCatalogueStore(mockConfig);
    });

    it('setLocalData writes @id and caches', async () => {
      const id = 'store://local.test';
      const result = await store.setLocalData({ name: 'T' }, id);
      expect(result).to.equal(id);
      const cached = await store.get(id);
      expect(cached).to.include({ '@id': id, name: 'T' });
    });

    it('setLocalData dispatches "resoureReady"', async () => {
      const id = 'store://local.test2';
      let fired = false;
      const handler = () => {
        fired = true;
      };
      document.addEventListener('resoureReady', handler);
      await store.setLocalData({ x: 1 }, id);
      document.removeEventListener('resoureReady', handler);
      expect(fired).to.be.true;
    });

    it('setLocalData handles cache.set error', async () => {
      cy.stub(store.cache, 'set').throws(new Error('boom'));
      const id = 'store://local.err';
      const result = await store.setLocalData({}, id);
      expect(result).to.be.null;
    });
  });

  describe('getData', () => {
    beforeEach(() => {
      // Clear cached token state to ensure auth intercept is hit each time
      localStorage.removeItem('fc_token_state');
    });

    it('creates a local container, populates it and dispatches "save"', () => {
      cy.intercept('POST', '**/protocol/openid-connect/token', {
        statusCode: 200,
        body: {
          access_token: 'mock',
          token_type: 'Bearer',
          expires_in: 3600,
        },
      }).as('auth');

      cy.intercept('GET', '**/self-descriptions', {
        statusCode: 200,
        body: {
          items: [
            { meta: { sdHash: 'hash-1' } },
            { meta: { sdHash: 'hash-2' } },
          ],
        },
      }).as('fcList');

      const SD_BODY = {
        verifiableCredential: {
          issuanceDate: '2024-01-01T00:00:00Z',
          expirationDate: '2024-12-31T23:59:59Z',
          credentialSubject: {
            '@id': 'urn:svc:1',
            '@type': ['gax-trust-framework:ServiceOffering'],
            'dcat:service': {
              'dcterms:title': 'Service A',
              'rdfs:comment': 'A test service',
              'dcat:keyword': ['test'],
              'dcat:endpointURL': 'https://example.com/api',
              'dcterms:creator': {
                'foaf:name': 'Test Org',
                'foaf:thumbnail': { 'rdf:resource': 'https://img/logo.png' },
              },
            },
            'gax-core:operatedBy': { '@id': 'did:example:provider-1' },
          },
        },
        proof: {},
      };

      cy.intercept('GET', '**/self-descriptions/hash-1', {
        statusCode: 200,
        body: SD_BODY,
      }).as('fcSD1');

      cy.intercept('GET', '**/self-descriptions/hash-2', {
        statusCode: 200,
        body: SD_BODY,
      }).as('fcSD2');

      cy.window().then(() => {
        const store = new FederatedCatalogueStore(mockConfig);

        const onSave = new Promise<any>(resolve => {
          const handler = (e: any) => {
            document.removeEventListener('save', handler);
            resolve(e.detail?.resource);
          };
          document.addEventListener('save', handler);
        });

        const resultPromise = store.getData({
          targetType: 'tems:Service',
        });

        cy.wait('@fcList');
        cy.wait('@fcSD1');
        cy.wait('@fcSD2');

        cy.wrap(resultPromise, { timeout: 1500 }).then((result: any) => {
          expect(result).to.exist;
          expect(result['@type']).to.equal('ldp:Container');
          // Container @id is generated from endpoint hash
          expect(result['@id']).to.match(
            /^store:\/\/local\.fc-[a-z0-9]+-default\/$/i,
          );
          expect(result['ldp:contains']).to.be.an('array').and.not.empty;
        });

        cy.wrap(onSave, { timeout: 1500 }).then((payload: any) => {
          expect(payload)
            .to.have.property('@id')
            .that.matches(/^store:\/\/local\.fc-[a-z0-9]+-default\/$/i);
        });
      });
    });

    it('reuses cached container on subsequent call (does not refetch list)', () => {
      const fc = (p: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${p}`;

      const VC_BODY = {
        verifiableCredential: {
          issuanceDate: '2024-01-01T00:00:00Z',
          expirationDate: '2024-12-31T23:59:59Z',
          credentialSubject: {
            '@id': 'urn:svc:svc-1',
            'dcat:service': {
              'dcterms:title': 'Service A',
              'rdfs:comment': 'Desc',
              'dcat:keyword': ['kw'],
              'dcat:endpointURL': 'https://example.com/api',
              'dcterms:creator': {
                'foaf:name': 'Org',
                'foaf:thumbnail': { 'rdf:resource': 'https://img/logo.png' },
              },
            },
            'gax-core:operatedBy': { '@id': 'did:example:provider-1' },
          },
        },
        proof: {},
      };

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: { items: [{ meta: { sdHash: 'hash-1' } }] },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-1'), {
        statusCode: 200,
        body: VC_BODY,
      }).as('fcSD1');

      cy.window().then(() => {
        const store = new FederatedCatalogueStore(mockConfig);

        const first = store.getData({
          targetType: 'tems:Service',
        });

        cy.wait('@fcList');
        cy.wait('@fcSD1');

        cy.wrap(first).then((res: any) => {
          expect(res).to.exist;
          expect(res['@type']).to.equal('ldp:Container');
          expect(res['ldp:contains']).to.be.an('array').and.have.length(1);
        });

        cy.intercept('GET', fc('/self-descriptions')).as('fcListAgain');

        const second = store.getData({
          targetType: 'tems:Service',
        });

        cy.wrap(second).then((res: any) => {
          expect(res).to.exist;
          expect(res['@type']).to.equal('ldp:Container');
          expect(res['ldp:contains']).to.be.an('array').and.have.length(1);
        });

        cy.get('@fcListAgain.all').should(($calls: any) => {
          expect($calls, 'no extra GET /self-descriptions').to.have.length(0);
        });
      });
    });
  });

  describe('service url', () => {
    const mapEndpointURL = (endpointURL: string) => {
      const newStore = new FederatedCatalogueStore(mockConfig);
      const source = {
        verifiableCredential: {
          issuanceDate: '2024-01-01T00:00:00Z',
          expirationDate: '2024-12-31T23:59:59Z',
          credentialSubject: {
            '@id': 'urn:uuid:service-1',
            'dcat:service': {
              'dcterms:title': 'Service A',
              'rdfs:comment': 'A test service',
              'dcat:keyword': [],
              'dcat:endpointURL': endpointURL,
            },
          },
        },
      };
      const destination = (newStore as any).mapSourceToDestination(source, {
        temsServiceBase: mockConfig.temsServiceBase as string,
        temsCategoryBase: mockConfig.temsCategoryBase as string,
        temsImageBase: mockConfig.temsImageBase as string,
        temsProviderBase: mockConfig.temsProviderBase as string,
      });
      newStore.disconnectedCallback();
      return destination;
    };

    it('keeps only the origin of the expected host', () => {
      expect(mapEndpointURL('https://demo.isan.org/api/v1/service').url).to.eq(
        'https://demo.isan.org',
      );
    });

    it('keeps an address whose host only contains the expected name', () => {
      const addresses = [
        'https://demo.isan.org.example.com/api/v1/service',
        'https://example.com/demo.isan.org/api/v1/service',
        'https://demo.isan.org@example.com/api/v1/service',
      ];
      for (const address of addresses) {
        expect(mapEndpointURL(address).url, address).to.eq(address);
      }
    });

    it('maps an address that cannot be parsed', () => {
      expect(mapEndpointURL('demo.isan.org/api/v1/service').url).to.eq(
        'demo.isan.org/api/v1/service',
      );
    });
  });

  describe('session id', () => {
    const cachingConfig: StoreConfig = {
      ...mockConfig,
      enableLocalStorageMetadata: true,
    };

    beforeEach(() => sessionStorage.clear());
    afterEach(() => sessionStorage.clear());

    it('creates it with the Web Crypto API, not with Math.random', () => {
      const mathRandom = cy.spy(Math, 'random');
      const webCrypto = globalThis.crypto;
      const randomUUID =
        typeof webCrypto.randomUUID === 'function'
          ? cy.spy(webCrypto, 'randomUUID')
          : undefined;
      const getRandomValues = cy.spy(webCrypto, 'getRandomValues');

      const newStore = new FederatedCatalogueStore(cachingConfig);
      newStore.disconnectedCallback();

      const sessionId = sessionStorage.getItem('fc-session-id');
      expect(sessionId, 'a session id is stored').to.be.a('string');
      expect(sessionId).to.match(
        /^session-\d+-(?:[0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/,
      );
      expect(mathRandom, 'Math.random is not used').to.not.have.been.called;
      expect(
        Boolean(randomUUID?.called) || getRandomValues.called,
        'the Web Crypto API is used',
      ).to.be.true;
    });
  });
});

describe('FederatedCatalogueStoreAdapter', () => {
  let cfg: StoreConfig;

  beforeEach(() => {
    cfg = {
      type: StoreType.FederatedCatalogue,
      endpoint: 'https://api.example.com',
      temsServiceBase: 'https://tems.example.com/services/',
      temsCategoryBase: 'https://tems.example.com/categories/',
      temsImageBase: 'https://tems.example.com/images/',
      temsProviderBase: 'https://tems.example.com/providers/',
    };
  });

  it('throws when configuration is missing', () => {
    expect(() => FederatedCatalogueStoreAdapter.getStoreInstance()).to.throw(
      '[FederatedCatalogueStoreAdapter] configuration is required',
    );
  });

  it('creates an instance with a valid config', () => {
    const s = FederatedCatalogueStoreAdapter.getStoreInstance(cfg);
    expect(s).to.be.instanceOf(FederatedCatalogueStore);
  });

  it('creates new instances for each call to support multiple stores', () => {
    // The adapter intentionally creates new instances to support multiple stores with different configs
    const s1 = FederatedCatalogueStoreAdapter.getStoreInstance(cfg);
    const s2 = FederatedCatalogueStoreAdapter.getStoreInstance(cfg);
    // Each call creates a new instance (no singleton pattern)
    expect(s1).to.not.equal(s2);
    expect(s1).to.be.instanceOf(FederatedCatalogueStore);
    expect(s2).to.be.instanceOf(FederatedCatalogueStore);
  });

  it('validates required TEMS fields', () => {
    const bad = { ...cfg } as any;
    bad.temsServiceBase = undefined;
    bad.temsCategoryBase = undefined;
    bad.temsImageBase = undefined;
    bad.temsProviderBase = undefined;

    expect(() => FederatedCatalogueStoreAdapter.getStoreInstance(bad)).to.throw(
      '[FederatedCatalogueStoreAdapter] Missing required configuration fields: temsServiceBase, temsCategoryBase, temsImageBase, temsProviderBase',
    );
  });
});
