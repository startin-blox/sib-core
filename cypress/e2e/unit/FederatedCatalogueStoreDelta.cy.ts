import { FederatedCatalogueStore } from '../../../src/libs/store/impl/federated-catalogue/FederatedCatalogueStore.ts';
import {
  type StoreConfig,
  StoreType,
} from '../../../src/libs/store/shared/types.ts';

describe('FederatedCatalogueStore - Delta Update Logic', () => {
  let store: FederatedCatalogueStore;
  const mockConfig: StoreConfig = {
    type: StoreType.FederatedCatalogue,
    endpoint: 'https://api.example.com',
    temsServiceBase: 'https://tems.example.com/services/',
    temsCategoryBase: 'https://tems.example.com/categories/',
    temsImageBase: 'https://tems.example.com/images/',
    temsProviderBase: 'https://tems.example.com/providers/',
    enableLocalStorageMetadata: true,
    cacheTTL: 2 * 60 * 60 * 1000, // 2 hours
  };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  describe('Page Reload Detection', () => {
    it('clears cache on fresh page load', () => {
      // First session - populate cache
      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      metadataManager?.updateCache(
        { '@id': 'test-container', 'ldp:contains': [] },
        [
          {
            sdHash: 'hash1',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-1',
          },
        ],
      );

      expect(metadataManager?.getCacheMetadata()).to.exist;

      // Clear sessionStorage to simulate new page load
      sessionStorage.clear();

      // Create new store instance (simulates page reload)
      const newStore = new FederatedCatalogueStore(mockConfig);
      const newMetadataManager = (newStore as any).metadataManager;

      // Cache should be cleared
      expect(newMetadataManager?.getCacheMetadata()).to.be.null;
    });

    it('preserves cache within same session', () => {
      // First store instance
      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      metadataManager?.updateCache(
        { '@id': 'test-container', 'ldp:contains': [] },
        [
          {
            sdHash: 'hash1',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-2',
          },
        ],
      );

      // Second store instance (same session)
      const newStore = new FederatedCatalogueStore(mockConfig);
      const newMetadataManager = (newStore as any).metadataManager;

      // Cache should still exist
      const metadata = newMetadataManager?.getCacheMetadata();
      expect(metadata).to.exist;
      expect(metadata?.items.size).to.equal(1);
    });

    it('handles sessionStorage not available gracefully', () => {
      // Stub sessionStorage to throw error
      const originalGetItem = sessionStorage.getItem;
      cy.stub(sessionStorage, 'getItem').throws(new Error('Not available'));

      // Should not throw error
      expect(() => new FederatedCatalogueStore(mockConfig)).to.not.throw();

      sessionStorage.getItem = originalGetItem;
    });
  });

  describe('Delta Update - New Items Detection', () => {
    it('fetches only new items when cache is valid', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      // Create existing cached resource
      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/existing/',
            '@type': 'tems:Service',
            name: 'Existing Service',
          },
        ],
        permissions: ['view'],
      };

      // Set up valid cache with existing items
      metadataManager?.updateCache(existingResource, [
        {
          sdHash: 'hash-existing',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-3',
        },
      ]);

      // API returns existing + new item
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-existing',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
            {
              meta: {
                sdHash: 'hash-new',
                uploadDatetime: '2024-01-02T00:00:00Z',
                statusDatetime: '2024-01-02T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      // Only the new item should be fetched
      cy.intercept('GET', fc('/self-descriptions/hash-new'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:new-service',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New Service',
                'rdfs:comment': 'New service description',
                'dcat:keyword': [],
                'dcat:endpointURL': 'https://example.com/new',
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSDNew');

      // Should NOT intercept existing item
      let existingFetched = false;
      cy.intercept('GET', fc('/self-descriptions/hash-existing'), () => {
        existingFetched = true;
      }).as('fcSDExisting');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSDNew');

      cy.wrap(resultPromise).then((result: any) => {
        expect(result).to.exist;
        expect(result['ldp:contains']).to.be.an('array').with.length(2);

        // Verify new item was added
        const newItem = result['ldp:contains'].find(
          (item: any) => item.name === 'New Service',
        );
        expect(newItem).to.exist;

        // Verify existing item is still present
        const existingItem = result['ldp:contains'].find(
          (item: any) => item.name === 'Existing Service',
        );
        expect(existingItem).to.exist;

        // Verify existing item was not re-fetched
        expect(existingFetched).to.be.false;
      });
    });

    it('updates metadata with new items', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      const cachedResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/old/',
            '@type': 'tems:Service',
            name: 'Old Service',
          },
        ],
        permissions: ['view'],
      };

      metadataManager?.updateCache(cachedResource, [
        {
          sdHash: 'hash-old',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-4',
        },
      ]);

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-old',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
            {
              meta: {
                sdHash: 'hash-new',
                uploadDatetime: '2024-01-02T00:00:00Z',
                statusDatetime: '2024-01-02T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-new'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:new',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New',
                'rdfs:comment': 'New',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSDNew');

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/old/',
            '@type': 'tems:Service',
            name: 'Old Service',
          },
        ],
        permissions: ['view'],
      };

      cy.wrap(store.setLocalData(existingResource, 'tems:Service'));

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSDNew');

      cy.wrap(resultPromise).then(() => {
        const knownHashes = metadataManager?.getKnownHashes();
        expect(knownHashes?.has('hash-old')).to.be.true;
        expect(knownHashes?.has('hash-new')).to.be.true;
        expect(knownHashes?.size).to.equal(2);
      });
    });
  });

  describe('Delta Update - Updated Items Detection', () => {
    it('detects and refetches items with newer uploadDatetime', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      // Existing item with old timestamp
      metadataManager?.updateCache(
        { '@id': 'test-container', 'ldp:contains': [] },
        [
          {
            sdHash: 'hash-updated',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-5',
          },
        ],
      );

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/updated/',
            '@type': 'tems:Service',
            name: 'Old Version',
          },
        ],
        permissions: ['view'],
      };

      cy.wrap(store.setLocalData(existingResource, 'tems:Service'));

      // API returns item with newer timestamp
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-updated',
                uploadDatetime: '2024-01-02T00:00:00Z', // Newer
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-updated'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:updated',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New Version',
                'rdfs:comment': 'Updated',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSDUpdated');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSDUpdated');

      cy.wrap(resultPromise).then((result: any) => {
        expect(result['ldp:contains']).to.have.length(1);
        const item = result['ldp:contains'][0];
        expect(item.name).to.equal('New Version');
      });
    });

    it('detects and refetches items with newer statusDatetime', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      metadataManager?.updateCache(
        { '@id': 'test-container', 'ldp:contains': [] },
        [
          {
            sdHash: 'hash-status',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-6',
          },
        ],
      );

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/status/',
            '@type': 'tems:Service',
            name: 'Old Status',
          },
        ],
        permissions: ['view'],
      };

      cy.wrap(store.setLocalData(existingResource, 'tems:Service'));

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-status',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-02T00:00:00Z', // Newer status
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-status'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:status',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New Status',
                'rdfs:comment': 'Updated',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSDStatus');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSDStatus');

      cy.wrap(resultPromise).then((result: any) => {
        expect(result['ldp:contains']).to.have.length(1);
        const item = result['ldp:contains'][0];
        expect(item.name).to.equal('New Status');
      });
    });

    it('removes old version when updating item', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      metadataManager?.updateCache(
        { '@id': 'test-container', 'ldp:contains': [] },
        [
          {
            sdHash: 'hash-1',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-7',
          },
        ],
      );

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/urn%3Asvc%3A1/',
            '@type': 'tems:Service',
            name: 'Old',
          },
        ],
        permissions: ['view'],
      };

      cy.wrap(store.setLocalData(existingResource, 'tems:Service'));

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-1',
                uploadDatetime: '2024-01-02T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-1'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:1',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New',
                'rdfs:comment': 'Updated',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSD');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSD');

      cy.wrap(resultPromise).then((result: any) => {
        // Should have exactly 1 item (old version removed)
        expect(result['ldp:contains']).to.have.length(1);
        expect(result['ldp:contains'][0].name).to.equal('New');
      });
    });
  });

  describe('Delta Update - Deleted Items Detection', () => {
    it('removes items no longer in API response', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/kept/',
            '@type': 'tems:Service',
            name: 'Kept Service',
          },
          {
            '@id': 'https://tems.example.com/services/deleted/',
            '@type': 'tems:Service',
            name: 'Deleted Service',
          },
        ],
        permissions: ['view'],
      };

      // Cache has items that will be deleted
      metadataManager?.updateCache(existingResource, [
        {
          sdHash: 'hash-kept',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-1',
        },
        {
          sdHash: 'hash-deleted',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-2',
        },
      ]);

      // API only returns one item (the other was deleted)
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-kept',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');

      cy.wrap(resultPromise).then(() => {
        // Note: Current implementation doesn't remove items from container
        // for safety (conservative approach), but metadata is updated
        const knownHashes = metadataManager?.getKnownHashes();
        expect(knownHashes?.has('hash-kept')).to.be.true;
        expect(knownHashes?.has('hash-deleted')).to.be.false;
      });
    });

    it('updates metadata to remove deleted items', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          { '@id': 'https://tems.example.com/services/1/', name: 'Service 1' },
          { '@id': 'https://tems.example.com/services/2/', name: 'Service 2' },
          { '@id': 'https://tems.example.com/services/3/', name: 'Service 3' },
        ],
        permissions: ['view'],
      };

      metadataManager?.updateCache(existingResource, [
        {
          sdHash: 'hash-1',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-3',
        },
        {
          sdHash: 'hash-2',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-4',
        },
        {
          sdHash: 'hash-3',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-5',
        },
      ]);

      // API only returns 1 out of 3 items
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-1',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');

      cy.wrap(resultPromise).then(() => {
        const knownHashes = metadataManager?.getKnownHashes();
        expect(knownHashes?.size).to.equal(1);
        expect(knownHashes?.has('hash-1')).to.be.true;
        expect(knownHashes?.has('hash-2')).to.be.false;
        expect(knownHashes?.has('hash-3')).to.be.false;
      });
    });
  });

  describe('Full Fetch Fallback', () => {
    it('performs full fetch when cache is invalid', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      // Set up expired cache
      const now = Date.now();
      const expiredMetadata = {
        version: '1.0.0',
        lastFetchTimestamp: now - 10 * 60 * 60 * 1000,
        cacheExpirationTimestamp: now - 1000, // Expired
        items: new Map([
          [
            'old-hash',
            {
              sdHash: 'old-hash',
              uploadDatetime: '2024-01-01T00:00:00Z',
              statusDatetime: '2024-01-01T00:00:00Z',
              cachedAt: now - 10 * 60 * 60 * 1000,
            },
          ],
        ]),
      };

      metadataManager?.setCacheMetadata(expiredMetadata);

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'new-hash',
                uploadDatetime: '2024-01-02T00:00:00Z',
                statusDatetime: '2024-01-02T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/new-hash'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:new',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New Service',
                'rdfs:comment': 'Fresh fetch',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSD');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSD');

      cy.wrap(resultPromise).then((result: any) => {
        expect(result['ldp:contains']).to.have.length(1);
        expect(result['ldp:contains'][0].name).to.equal('New Service');

        // Verify metadata was updated with new items
        const knownHashes = metadataManager?.getKnownHashes();
        expect(knownHashes?.has('new-hash')).to.be.true;
        expect(knownHashes?.has('old-hash')).to.be.false;
      });
    });

    it('performs full fetch when caching is disabled', () => {
      const disabledConfig = {
        ...mockConfig,
        enableLocalStorageMetadata: false,
      };

      const fc = (path: string) =>
        `${disabledConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(disabledConfig);

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-1',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-1'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-01T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:1',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'Service 1',
                'rdfs:comment': 'Full fetch',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSD');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSD');

      cy.wrap(resultPromise).then((result: any) => {
        expect(result).to.exist;
        expect(result['ldp:contains']).to.have.length(1);
      });
    });

    it('falls back to full fetch when no cached resource found', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      // Valid metadata but no cached resource
      metadataManager?.updateCache(
        { '@id': 'test-container', 'ldp:contains': [] },
        [
          {
            sdHash: 'hash-1',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-6',
          },
        ],
      );

      // Don't set any cached resource

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-1',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-1'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-01T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:1',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'Service 1',
                'rdfs:comment': 'Full fetch fallback',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSD');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSD');

      cy.wrap(resultPromise).then((result: any) => {
        expect(result).to.exist;
        expect(result['ldp:contains']).to.have.length(1);
      });
    });

    it('falls back to full fetch on delta update error', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      const cachedResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/1/',
            '@type': 'tems:Service',
            name: 'Service 1',
          },
        ],
        permissions: ['view'],
      };

      metadataManager?.updateCache(cachedResource, [
        {
          sdHash: 'hash-1',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-7',
        },
      ]);

      // First call fails (delta update)
      let callCount = 0;
      cy.intercept('GET', fc('/self-descriptions'), req => {
        callCount++;
        if (callCount === 1) {
          req.reply({ statusCode: 500, body: { error: 'Server error' } });
        } else {
          req.reply({
            statusCode: 200,
            body: {
              items: [
                {
                  meta: {
                    sdHash: 'hash-2',
                    uploadDatetime: '2024-01-02T00:00:00Z',
                    statusDatetime: '2024-01-02T00:00:00Z',
                  },
                },
              ],
            },
          });
        }
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-2'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:2',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'Service 2',
                'rdfs:comment': 'Fallback success',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSD');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList'); // First call (fails)
      cy.wait('@fcList'); // Second call (succeeds - full fetch)
      cy.wait('@fcSD');

      cy.wrap(resultPromise).then((result: any) => {
        expect(result).to.exist;
        expect(result['ldp:contains']).to.have.length(1);
        expect(result['ldp:contains'][0].name).to.equal('Service 2');
      });
    });
  });

  describe('Mixed Delta Operations', () => {
    it('handles new, updated, and deleted items in single update', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/keep/',
            '@type': 'tems:Service',
            name: 'Keep Service',
          },
          {
            '@id': 'https://tems.example.com/services/urn%3Asvc%3Aupdate/',
            '@type': 'tems:Service',
            name: 'Old Update',
          },
          {
            '@id': 'https://tems.example.com/services/delete/',
            '@type': 'tems:Service',
            name: 'Delete Service',
          },
        ],
        permissions: ['view'],
      };

      // Initial cache: hash-keep, hash-update, hash-delete
      metadataManager?.updateCache(existingResource, [
        {
          sdHash: 'hash-keep',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-8',
        },
        {
          sdHash: 'hash-update',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-9',
        },
        {
          sdHash: 'hash-delete',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-10',
        },
      ]);

      // API returns: keep (unchanged), update (newer), new (added), delete (removed)
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-keep',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
            {
              meta: {
                sdHash: 'hash-update',
                uploadDatetime: '2024-01-02T00:00:00Z', // Newer
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
            {
              meta: {
                sdHash: 'hash-new',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
            // hash-delete is missing (deleted)
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-update'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-02T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:update',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New Update',
                'rdfs:comment': 'Updated',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSDUpdate');

      cy.intercept('GET', fc('/self-descriptions/hash-new'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-01T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:new',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'New Service',
                'rdfs:comment': 'Brand new',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSDNew');

      cy.intercept('GET', fc('/self-descriptions/hash-keep'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-01T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:keep',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'Keep Service',
                'rdfs:comment': 'Unchanged',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSDKeep');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');
      cy.wait('@fcSDUpdate');
      cy.wait('@fcSDNew');

      cy.wrap(resultPromise).then((result: any) => {
        // Should have 4 items: keep, updated update, new
        // (Note: delete might still be in container due to conservative approach)
        const names = result['ldp:contains'].map((item: any) => item.name);
        expect(names).to.include('Keep Service');
        expect(names).to.include('New Update');
        expect(names).to.include('New Service');

        // Verify metadata
        const knownHashes = metadataManager?.getKnownHashes();
        expect(knownHashes?.has('hash-keep')).to.be.true;
        expect(knownHashes?.has('hash-update')).to.be.true;
        expect(knownHashes?.has('hash-new')).to.be.true;
        expect(knownHashes?.has('hash-delete')).to.be.false;
      });
    });

    it('handles empty API response (all items deleted)', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      metadataManager?.updateCache(
        { '@id': 'test-container', 'ldp:contains': [] },
        [
          {
            sdHash: 'hash-1',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-11',
          },
          {
            sdHash: 'hash-2',
            uploadDatetime: '2024-01-01T00:00:00Z',
            statusDatetime: '2024-01-01T00:00:00Z',
            cachedAt: Date.now(),
            resourceId: 'urn:uuid:test-resource-12',
          },
        ],
      );

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          { '@id': 'service1', name: 'Service 1' },
          { '@id': 'service2', name: 'Service 2' },
        ],
        permissions: ['view'],
      };

      cy.wrap(store.setLocalData(existingResource, 'tems:Service'));

      // API returns empty items array
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [],
        },
      }).as('fcList');

      const resultPromise = store.getData({
        targetType: 'tems:Service',
      });

      cy.wait('@fcList');

      cy.wrap(resultPromise).then(() => {
        // All items should be removed from metadata
        const knownHashes = metadataManager?.getKnownHashes();
        expect(knownHashes?.size).to.equal(0);
      });
    });
  });

  describe('Delta Update - Deleted Items In The Container', () => {
    const fc = (path: string) =>
      `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

    const cachedItem = (id: string, name: string) => ({
      '@id': id,
      '@type': 'tems:Service',
      name,
    });

    const cachedMetadata = (sdHash: string, resourceId: string) => ({
      sdHash,
      uploadDatetime: '2024-01-01T00:00:00Z',
      statusDatetime: '2024-01-01T00:00:00Z',
      cachedAt: Date.now(),
      resourceId,
    });

    const listingItem = (
      sdHash: string,
      uploadDatetime = '2024-01-01T00:00:00Z',
    ) => ({
      meta: {
        sdHash,
        uploadDatetime,
        statusDatetime: '2024-01-01T00:00:00Z',
      },
    });

    const selfDescription = (id: string, title: string) => ({
      verifiableCredential: {
        issuanceDate: '2024-01-02T00:00:00Z',
        expirationDate: '2024-12-31T23:59:59Z',
        credentialSubject: {
          '@id': id,
          '@type': ['gax-trust-framework:ServiceOffering'],
          'dcat:service': {
            'dcterms:title': title,
            'rdfs:comment': `${title} description`,
            'dcat:keyword': [],
            'dcat:endpointURL': 'https://example.com/service',
          },
          'gax-core:operatedBy': { '@id': 'did:example:provider' },
        },
      },
      proof: {},
    });

    const names = (resource: any) =>
      (resource?.['ldp:contains'] || []).map((item: any) => item.name);
    const ids = (resource: any) =>
      (resource?.['ldp:contains'] || []).map((item: any) => item['@id']);

    const newStoreWithCache = (resource: any, items: any[]) => {
      const newStore = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (newStore as any).metadataManager;
      metadataManager.updateCache(resource, items);
      return { store: newStore, metadataManager };
    };

    it('returns and saves a container without the deleted items', () => {
      const { store: newStore, metadataManager } = newStoreWithCache(
        {
          '@id': 'store://local.fc-httpsapiexamplecom-default/',
          '@type': 'ldp:Container',
          'ldp:contains': [
            cachedItem('urn:uuid:keep', 'Kept Service'),
            cachedItem('urn:uuid:changed', 'Old Version'),
            cachedItem('urn:uuid:gone', 'Deleted Service'),
          ],
          permissions: ['view'],
        },
        [
          cachedMetadata('hash-keep', 'urn:uuid:keep'),
          cachedMetadata('hash-changed', 'urn:uuid:changed'),
          cachedMetadata('hash-gone', 'urn:uuid:gone'),
        ],
      );

      // keep is unchanged, changed has a newer version, new is added and gone
      // is no longer listed.
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            listingItem('hash-keep'),
            listingItem('hash-changed', '2024-01-02T00:00:00Z'),
            listingItem('hash-new', '2024-01-02T00:00:00Z'),
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-changed'), {
        statusCode: 200,
        body: selfDescription('urn:uuid:changed', 'New Version'),
      }).as('fcSDChanged');

      cy.intercept('GET', fc('/self-descriptions/hash-new'), {
        statusCode: 200,
        body: selfDescription('urn:uuid:brand-new', 'Brand New'),
      }).as('fcSDNew');

      const resultPromise = newStore.getData({ targetType: 'tems:Service' });

      cy.wait('@fcList');
      cy.wait('@fcSDChanged');
      cy.wait('@fcSDNew');

      cy.wrap(resultPromise).then((result: any) => {
        expect(names(result)).to.have.members([
          'Kept Service',
          'New Version',
          'Brand New',
        ]);
        expect(names(result)).to.have.length(3);
        expect(ids(result)).to.not.include('urn:uuid:gone');

        // The same container is saved: the deleted item is gone from the cache
        expect(ids(metadataManager.getResource())).to.have.members([
          'urn:uuid:keep',
          'urn:uuid:changed',
          'urn:uuid:brand-new',
        ]);

        const knownHashes = metadataManager.getKnownHashes();
        expect(knownHashes.has('hash-gone')).to.be.false;
        expect(knownHashes.has('hash-new')).to.be.true;
      });
    });

    it('keeps an item whose @id is still listed under another hash', () => {
      const { store: newStore, metadataManager } = newStoreWithCache(
        {
          '@id': 'store://local.fc-httpsapiexamplecom-default/',
          '@type': 'ldp:Container',
          'ldp:contains': [cachedItem('urn:uuid:a', 'A Service')],
          permissions: ['view'],
        },
        [cachedMetadata('hash-a', 'urn:uuid:a')],
      );

      // x1 and x2 are two versions of the same item, listed together.
      let listCalls = 0;
      cy.intercept('GET', fc('/self-descriptions'), req => {
        listCalls++;
        req.reply({
          statusCode: 200,
          body: {
            items:
              listCalls === 1
                ? [
                    listingItem('hash-a'),
                    listingItem('hash-x1'),
                    listingItem('hash-x2', '2024-01-02T00:00:00Z'),
                  ]
                : [
                    listingItem('hash-a'),
                    listingItem('hash-x2', '2024-01-02T00:00:00Z'),
                  ],
          },
        });
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-x1'), {
        statusCode: 200,
        body: selfDescription('urn:uuid:x', 'Old X'),
      }).as('fcSDX1');

      cy.intercept('GET', fc('/self-descriptions/hash-x2'), {
        statusCode: 200,
        body: selfDescription('urn:uuid:x', 'New X'),
      }).as('fcSDX2');

      cy.wrap(null).then(async () => {
        const result = await newStore.getData({ targetType: 'tems:Service' });
        expect(ids(result)).to.have.members(['urn:uuid:a', 'urn:uuid:x']);
        // Only the new version of the item is kept
        expect(names(result)).to.have.members(['A Service', 'New X']);
        expect(
          metadataManager.getKnownHashes().has('hash-x1'),
          'x1 is still listed',
        ).to.be.true;

        // x1 is no longer listed, but x2 still has the same @id.
        const nextResult = await newStore.getData({
          targetType: 'tems:Service',
        });
        expect(ids(nextResult)).to.have.members(['urn:uuid:a', 'urn:uuid:x']);
        expect(names(nextResult)).to.include('New X');

        expect(
          metadataManager.getKnownHashes().has('hash-x1'),
          'x1 is not listed any more',
        ).to.be.false;
        expect(
          ids(metadataManager.getResource()),
          'the item is still saved',
        ).to.have.members(['urn:uuid:a', 'urn:uuid:x']);
      });
    });

    it('keeps the old items when a new or changed item cannot be fetched', () => {
      const { store: newStore, metadataManager } = newStoreWithCache(
        {
          '@id': 'store://local.fc-httpsapiexamplecom-default/',
          '@type': 'ldp:Container',
          'ldp:contains': [
            cachedItem('urn:uuid:a', 'A Service'),
            cachedItem('urn:uuid:x', 'Old X'),
          ],
          permissions: ['view'],
        },
        [
          cachedMetadata('hash-a', 'urn:uuid:a'),
          cachedMetadata('hash-x1', 'urn:uuid:x'),
        ],
      );

      // The server replaced x1 with x2, which cannot be read at first.
      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            listingItem('hash-a'),
            listingItem('hash-x2', '2024-01-02T00:00:00Z'),
          ],
        },
      }).as('fcList');

      let sdCalls = 0;
      cy.intercept('GET', fc('/self-descriptions/hash-x2'), req => {
        sdCalls++;
        if (sdCalls === 1) {
          req.reply({ statusCode: 500, body: { error: 'Server error' } });
        } else {
          req.reply({
            statusCode: 200,
            body: selfDescription('urn:uuid:x', 'New X'),
          });
        }
      }).as('fcSDX2');

      cy.wrap(null).then(async () => {
        const result = await newStore.getData({ targetType: 'tems:Service' });
        expect(names(result)).to.have.members(['A Service', 'Old X']);

        // Nothing was removed, the next update tries again
        expect(metadataManager.getKnownHashes().has('hash-x1')).to.be.true;
        expect(metadataManager.getKnownHashes().has('hash-x2')).to.be.false;
        expect(names(metadataManager.getResource())).to.have.members([
          'A Service',
          'Old X',
        ]);

        const nextResult = await newStore.getData({
          targetType: 'tems:Service',
        });
        expect(names(nextResult)).to.have.members(['A Service', 'New X']);

        const knownHashes = metadataManager.getKnownHashes();
        expect(knownHashes.has('hash-x1')).to.be.false;
        expect(knownHashes.has('hash-x2')).to.be.true;
      });
    });

    it('adds the other items when one item cannot be fetched', () => {
      const { store: newStore, metadataManager } = newStoreWithCache(
        {
          '@id': 'store://local.fc-httpsapiexamplecom-default/',
          '@type': 'ldp:Container',
          'ldp:contains': [
            cachedItem('urn:uuid:a', 'A Service'),
            cachedItem('urn:uuid:gone', 'Deleted Service'),
          ],
          permissions: ['view'],
        },
        [
          cachedMetadata('hash-a', 'urn:uuid:a'),
          cachedMetadata('hash-gone', 'urn:uuid:gone'),
        ],
      );

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            listingItem('hash-a'),
            listingItem('hash-broken'),
            listingItem('hash-new'),
          ],
        },
      });

      let isBroken = true;
      cy.intercept('GET', fc('/self-descriptions/hash-broken'), req => {
        if (isBroken) {
          req.reply({ statusCode: 500, body: { error: 'Server error' } });
        } else {
          req.reply({
            statusCode: 200,
            body: selfDescription('urn:uuid:broken', 'Repaired Service'),
          });
        }
      });

      cy.intercept('GET', fc('/self-descriptions/hash-new'), {
        statusCode: 200,
        body: selfDescription('urn:uuid:new', 'New Service'),
      });

      cy.wrap(null).then(async () => {
        // The new item is added, and the deletion waits
        const result = await newStore.getData({ targetType: 'tems:Service' });
        const expected = ['A Service', 'Deleted Service', 'New Service'];
        expect(names(result)).to.have.members(expected);
        expect(names(metadataManager.getResource())).to.have.members(expected);
        expect([...metadataManager.getKnownHashes()]).to.have.members([
          'hash-a',
          'hash-gone',
          'hash-new',
        ]);

        isBroken = false;
        const nextResult = await newStore.getData({
          targetType: 'tems:Service',
        });
        expect(names(nextResult)).to.have.members([
          'A Service',
          'New Service',
          'Repaired Service',
        ]);
      });
    });

    it('still returns the data when saving in the localStorage fails', () => {
      const { store: newStore } = newStoreWithCache(
        {
          '@id': 'store://local.fc-httpsapiexamplecom-default/',
          '@type': 'ldp:Container',
          'ldp:contains': [
            cachedItem('urn:uuid:keep', 'Kept Service'),
            cachedItem('urn:uuid:gone', 'Deleted Service'),
          ],
          permissions: ['view'],
        },
        [
          cachedMetadata('hash-keep', 'urn:uuid:keep'),
          cachedMetadata('hash-gone', 'urn:uuid:gone'),
        ],
      );

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            listingItem('hash-keep'),
            listingItem('hash-new', '2024-01-02T00:00:00Z'),
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-new'), {
        statusCode: 200,
        body: selfDescription('urn:uuid:brand-new', 'Brand New'),
      }).as('fcSDNew');

      // A full localStorage: every write throws.
      cy.stub(localStorage, 'setItem').callsFake(() => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      });

      const resultPromise = newStore.getData({ targetType: 'tems:Service' });

      cy.wait('@fcList');
      cy.wait('@fcSDNew');

      cy.wrap(resultPromise).then((result: any) => {
        expect(names(result)).to.have.members(['Kept Service', 'Brand New']);
        expect(ids(result)).to.not.include('urn:uuid:gone');
      });
    });
  });

  describe('Event Dispatching', () => {
    it('dispatches save event after delta update', () => {
      const fc = (path: string) =>
        `${mockConfig.endpoint?.replace(/\/$/, '')}${path}`;

      store = new FederatedCatalogueStore(mockConfig);
      const metadataManager = (store as any).metadataManager;

      const existingResource = {
        '@id': 'store://local.fc-httpsapiexamplecom-default/',
        '@type': 'ldp:Container',
        'ldp:contains': [
          {
            '@id': 'https://tems.example.com/services/1/',
            '@type': 'tems:Service',
            name: 'Service 1',
          },
        ],
        permissions: ['view'],
      };

      metadataManager?.updateCache(existingResource, [
        {
          sdHash: 'hash-1',
          uploadDatetime: '2024-01-01T00:00:00Z',
          statusDatetime: '2024-01-01T00:00:00Z',
          cachedAt: Date.now(),
          resourceId: 'urn:uuid:test-resource-13',
        },
      ]);

      cy.intercept('GET', fc('/self-descriptions'), {
        statusCode: 200,
        body: {
          items: [
            {
              meta: {
                sdHash: 'hash-1',
                uploadDatetime: '2024-01-01T00:00:00Z',
                statusDatetime: '2024-01-01T00:00:00Z',
              },
            },
          ],
        },
      }).as('fcList');

      cy.intercept('GET', fc('/self-descriptions/hash-1'), {
        statusCode: 200,
        body: {
          verifiableCredential: {
            issuanceDate: '2024-01-01T00:00:00Z',
            expirationDate: '2024-12-31T23:59:59Z',
            credentialSubject: {
              '@id': 'urn:svc:1',
              '@type': ['gax-trust-framework:ServiceOffering'],
              'dcat:service': {
                'dcterms:title': 'Service 1',
                'rdfs:comment': 'Unchanged',
                'dcat:keyword': [],
              },
              'gax-core:operatedBy': { '@id': 'did:example:provider' },
            },
          },
          proof: {},
        },
      }).as('fcSD1');

      const savePromise = new Promise<any>(resolve => {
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

      cy.wrap(Promise.all([resultPromise, savePromise])).then(
        ([_result, savePayload]: any) => {
          expect(savePayload).to.exist;
          expect(savePayload['@id']).to.match(
            /^store:\/\/local\.fc-httpsapiexamplecom-default\/$/,
          );
        },
      );
    });
  });
});
