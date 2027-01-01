import { flattenAndCompact } from '../../../src/libs/store/impl/ldp/flatten-and-compact.ts';

describe('flattenAndCompact', () => {
  it('nested resources', () => {
    cy.fixture('jsonld/nested-resources.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/nested/child',
          '@type': 'https://example.org/vocab#Thing',
          'https://example.org/vocab#child': {
            '@id': 'https://example.org/nested/grandchild',
          },
          'https://example.org/vocab#name': 'Child',
        },
        {
          '@id': 'https://example.org/nested/grandchild',
          'https://example.org/vocab#name': 'Grandchild',
        },
        {
          '@id': 'https://example.org/nested/root',
          '@type': 'https://example.org/vocab#Thing',
          'https://example.org/vocab#child': {
            '@id': 'https://example.org/nested/child',
          },
          'https://example.org/vocab#name': 'Root',
        },
      ]);
    });
  });

  it('blank nodes are named by flatten', () => {
    cy.fixture('jsonld/blank-nodes.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': '_:b0',
          '@type': 'https://example.org/vocab#Person',
          'https://example.org/vocab#name': 'Anonymous child',
        },
        {
          '@id': '_:b1',
          '@type': 'https://example.org/vocab#Person',
          'https://example.org/vocab#name': 'Named blank',
        },
        {
          '@id': 'https://example.org/people/ada',
          '@type': 'https://example.org/vocab#Person',
          'https://example.org/vocab#child': {
            '@id': '_:b0',
          },
          'https://example.org/vocab#knows': {
            '@id': '_:b1',
          },
          'https://example.org/vocab#name': 'Ada',
        },
      ]);
    });
  });

  it('lists', () => {
    cy.fixture('jsonld/lists.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/list/doc',
          '@type': 'https://example.org/vocab#Document',
          'https://example.org/vocab#items': {
            '@list': [
              {
                '@id': 'https://example.org/list/first',
              },
              'second',
              3,
            ],
          },
        },
      ]);
    });
  });

  it('sets', () => {
    cy.fixture('jsonld/sets.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/set/doc',
          '@type': 'https://example.org/vocab#Document',
          'https://example.org/vocab#members': [
            {
              '@id': 'https://example.org/set/one',
            },
            {
              '@id': 'https://example.org/set/two',
            },
          ],
          'https://example.org/vocab#tags': ['alpha', 'beta'],
        },
      ]);
    });
  });

  it('typed values', () => {
    cy.fixture('jsonld/typed-values.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/typed/doc',
          '@type': 'https://example.org/vocab#Document',
          'https://example.org/vocab#active': {
            '@type': 'http://www.w3.org/2001/XMLSchema#boolean',
            '@value': true,
          },
          'https://example.org/vocab#code': {
            '@type': 'https://example.org/vocab#Code',
            '@value': 'A-1',
          },
          'https://example.org/vocab#count': {
            '@type': 'http://www.w3.org/2001/XMLSchema#integer',
            '@value': 3,
          },
          'https://example.org/vocab#date': {
            '@type': 'http://www.w3.org/2001/XMLSchema#date',
            '@value': '2026-01-02',
          },
          'https://example.org/vocab#pi': {
            '@type': 'http://www.w3.org/2001/XMLSchema#double',
            '@value': 3.14,
          },
          'https://example.org/vocab#plain': 'text',
        },
      ]);
    });
  });

  it('languages', () => {
    cy.fixture('jsonld/languages.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/languages/doc',
          '@type': 'https://example.org/vocab#Document',
          'https://example.org/vocab#description': {
            '@language': 'fr',
            '@value': 'Bonjour',
          },
          'https://example.org/vocab#label': {
            '@language': 'en',
            '@value': 'Hello',
          },
          'https://example.org/vocab#note': {
            '@language': 'es',
            '@value': 'Hola',
          },
        },
      ]);
    });
  });

  it('a @graph', () => {
    cy.fixture('jsonld/graph.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/graph/one',
          '@type': 'https://example.org/vocab#Thing',
          'https://example.org/vocab#name': 'One',
        },
        {
          '@id': 'https://example.org/graph/two',
          '@type': 'https://example.org/vocab#Thing',
          'https://example.org/vocab#name': 'Two',
          'https://example.org/vocab#related': {
            '@id': 'https://example.org/graph/one',
          },
        },
      ]);
    });
  });

  it('@reverse', () => {
    cy.fixture('jsonld/reverse.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/reverse/child',
          '@type': 'https://example.org/vocab#Person',
          'https://example.org/vocab#childOf': {
            '@id': 'https://example.org/reverse/parent',
          },
          'https://example.org/vocab#name': 'Child',
        },
        {
          '@id': 'https://example.org/reverse/parent',
          '@type': 'https://example.org/vocab#Person',
          'https://example.org/vocab#name': 'Parent',
        },
      ]);
    });
  });

  it('one resource described twice', () => {
    cy.fixture('jsonld/described-twice.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/twice/main',
          '@type': 'https://example.org/vocab#Thing',
          'https://example.org/vocab#name': 'Main',
          'https://example.org/vocab#other': {
            '@id': 'https://example.org/twice/shared',
          },
          'https://example.org/vocab#related': {
            '@id': 'https://example.org/twice/shared',
          },
        },
        {
          '@id': 'https://example.org/twice/shared',
          '@type': 'https://example.org/vocab#Thing',
          'https://example.org/vocab#description': 'Second',
          'https://example.org/vocab#name': 'First',
        },
      ]);
    });
  });

  it('@type: @id terms', () => {
    cy.fixture('jsonld/type-as-id.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': 'https://example.org/type-as-id/doc',
          '@type': 'https://example.org/vocab#Document',
          'https://example.org/vocab#author': [
            {
              '@id': 'https://example.org/type-as-id/author-a',
            },
            {
              '@id': 'https://example.org/type-as-id/author-b',
            },
          ],
          'https://example.org/vocab#link': {
            '@id': 'https://example.org/type-as-id/target',
          },
          'https://example.org/vocab#other':
            'https://example.org/type-as-id/plain',
        },
      ]);
    });
  });

  it('a DCAT catalogue', () => {
    cy.fixture('jsonld/dcat-catalog.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': '_:b0',
          '@type': 'http://www.w3.org/ns/dcat#Distribution',
          'http://purl.org/dc/terms/format': {
            '@id': 'urn:HttpData-PULL',
          },
          'http://www.w3.org/ns/dcat#accessService': {
            '@id': 'urn:uuid:232c7755-00e2-4bc5-b370-0eb710abe316',
          },
        },
        {
          '@id': '_:b1',
          '@type': 'http://www.w3.org/ns/dcat#Distribution',
          'http://purl.org/dc/terms/format': {
            '@id': 'urn:HttpData-PUSH',
          },
          'http://www.w3.org/ns/dcat#accessService': {
            '@id': 'urn:uuid:232c7755-00e2-4bc5-b370-0eb710abe316',
          },
        },
        {
          '@id': '_:b2',
          'http://www.w3.org/ns/odrl/2/action': {
            '@id': 'http://www.w3.org/ns/odrl/2/use',
          },
          'http://www.w3.org/ns/odrl/2/constraint': {
            '@id': '_:b3',
          },
        },
        {
          '@id': '_:b3',
          'http://www.w3.org/ns/odrl/2/leftOperand': {
            '@id': 'https://example.org/ns/DataAccess#level',
          },
          'http://www.w3.org/ns/odrl/2/operator': {
            '@id': 'http://www.w3.org/ns/odrl/2/eq',
          },
          'http://www.w3.org/ns/odrl/2/rightOperand': 'processing',
        },
        {
          '@id': '_:b4',
          '@type': 'http://www.w3.org/ns/dcat#Distribution',
          'http://purl.org/dc/terms/format': {
            '@id': 'urn:HttpData-PULL',
          },
          'http://www.w3.org/ns/dcat#accessService': {
            '@id': 'urn:uuid:232c7755-00e2-4bc5-b370-0eb710abe316',
          },
        },
        {
          '@id': '_:b5',
          '@type': 'http://www.w3.org/ns/dcat#Distribution',
          'http://purl.org/dc/terms/format': {
            '@id': 'urn:HttpData-PUSH',
          },
          'http://www.w3.org/ns/dcat#accessService': {
            '@id': 'urn:uuid:232c7755-00e2-4bc5-b370-0eb710abe316',
          },
        },
        {
          '@id': '_:b6',
          'http://www.w3.org/ns/odrl/2/action': {
            '@id': 'http://www.w3.org/ns/odrl/2/use',
          },
          'http://www.w3.org/ns/odrl/2/constraint': {
            '@id': '_:b7',
          },
        },
        {
          '@id': '_:b7',
          'http://www.w3.org/ns/odrl/2/leftOperand': {
            '@id': 'https://example.org/ns/DataAccess#level',
          },
          'http://www.w3.org/ns/odrl/2/operator': {
            '@id': 'http://www.w3.org/ns/odrl/2/eq',
          },
          'http://www.w3.org/ns/odrl/2/rightOperand': 'sensitive',
        },
        {
          '@id':
            'urn:ZGV2My1tZW1iZXItYW5kLWRhdGFwcm9jZXNzb3ItZGVm:ZGV2My10cmlhbDgtb2JqZWN0:MmM0N2IwMzQtMGFhMi00NGRlLWFhZDktNDE1ZGY4M2RmZmM0',
          '@type': 'http://www.w3.org/ns/odrl/2/Offer',
          'http://www.w3.org/ns/odrl/2/obligation': {
            '@id': '_:b2',
          },
          'http://www.w3.org/ns/odrl/2/permission': [],
          'http://www.w3.org/ns/odrl/2/prohibition': [],
        },
        {
          '@id':
            'urn:ZGV2My1zZW5zaXRpdmUtb25seS1kZWY=:ZGV2My10cmlhbDYtb2JqZWN0:Mzk0ZWYwZjYtMjYzNi00NGY5LTllYWMtYjUwMjEzNTkwNDA3',
          '@type': 'http://www.w3.org/ns/odrl/2/Offer',
          'http://www.w3.org/ns/odrl/2/obligation': {
            '@id': '_:b6',
          },
          'http://www.w3.org/ns/odrl/2/permission': [],
          'http://www.w3.org/ns/odrl/2/prohibition': [],
        },
        {
          '@id': 'urn:dev3-trial6-object',
          '@type': 'http://www.w3.org/ns/dcat#Dataset',
          'http://www.w3.org/ns/dcat#distribution': [
            {
              '@id': '_:b4',
            },
            {
              '@id': '_:b5',
            },
          ],
          'http://www.w3.org/ns/odrl/2/hasPolicy': {
            '@id':
              'urn:ZGV2My1zZW5zaXRpdmUtb25seS1kZWY=:ZGV2My10cmlhbDYtb2JqZWN0:Mzk0ZWYwZjYtMjYzNi00NGY5LTllYWMtYjUwMjEzNTkwNDA3',
          },
          'https://w3id.org/edc/v0.0.1/ns/description':
            'This asset requires Membership to view and SensitiveData credential to negotiate.',
          'https://w3id.org/edc/v0.0.1/ns/id': 'urn:dev3-trial6-object',
          'idx:IndexEntry':
            'https://api.tems-dev3.startinblox.com/indexes/objects/trial6/index',
        },
        {
          '@id': 'urn:dev3-trial8-object',
          '@type': 'http://www.w3.org/ns/dcat#Dataset',
          'http://www.w3.org/ns/dcat#distribution': [
            {
              '@id': '_:b0',
            },
            {
              '@id': '_:b1',
            },
          ],
          'http://www.w3.org/ns/odrl/2/hasPolicy': {
            '@id':
              'urn:ZGV2My1tZW1iZXItYW5kLWRhdGFwcm9jZXNzb3ItZGVm:ZGV2My10cmlhbDgtb2JqZWN0:MmM0N2IwMzQtMGFhMi00NGRlLWFhZDktNDE1ZGY4M2RmZmM0',
          },
          'https://w3id.org/edc/v0.0.1/ns/description':
            'This asset requires Membership to view and negotiate.',
          'https://w3id.org/edc/v0.0.1/ns/id': 'urn:dev3-trial8-object',
          'idx:IndexEntry':
            'https://api.tems-dev3.startinblox.com/indexes/objects/trial8/index',
        },
        {
          '@id': 'urn:uuid:232c7755-00e2-4bc5-b370-0eb710abe316',
          '@type': 'http://www.w3.org/ns/dcat#DataService',
          'http://www.w3.org/ns/dcat#endpointDescription': 'dspace:connector',
          'http://www.w3.org/ns/dcat#endpointURL':
            'http://provider-qna-controlplane:8082/api/dsp',
          'http://www.w3.org/ns/dcat#endpointUrl':
            'http://provider-qna-controlplane:8082/api/dsp',
        },
        {
          '@id': 'urn:uuid:4f7475b7-f902-4d77-84fa-ee010b18a0ae',
          '@type': 'http://www.w3.org/ns/dcat#Catalog',
          'http://www.w3.org/ns/dcat#dataset': [
            {
              '@id': 'urn:dev3-trial8-object',
            },
            {
              '@id': 'urn:dev3-trial6-object',
            },
          ],
          'http://www.w3.org/ns/dcat#distribution': [],
          'http://www.w3.org/ns/dcat#service': {
            '@id': 'urn:uuid:232c7755-00e2-4bc5-b370-0eb710abe316',
          },
          'https://w3id.org/dspace/v0.8/participantId':
            'did:web:provider-identityhub%3A7083:provider',
        },
      ]);
    });
  });

  it('an LDP container with permissions', () => {
    cy.fixture('jsonld/ldp-container.jsonld').then(async fixture => {
      const resource =
        typeof fixture === 'string' ? JSON.parse(fixture) : fixture;
      expect(await flattenAndCompact(resource)).to.deep.equal([
        {
          '@id': '/examples/data/list/users/user-1-skills.jsonld',
          '@type': 'http://www.w3.org/ns/ldp#Container',
          'http://www.w3.org/ns/auth/acl#accessControl': 'view',
          'http://www.w3.org/ns/ldp#contains': {
            '@id': '/examples/data/list/skills/skill-2.jsonld',
          },
        },
        {
          '@id': '/examples/data/list/users/user-1.jsonld',
          '@type': 'http://xmlns.com/foaf/0.1/user',
          'http://www.w3.org/2000/01/rdf-schema#label': 'Test User',
          'http://www.w3.org/ns/auth/acl#accessControl': 'view',
          'https://cdn.startinblox.com/owl#skills': {
            '@id': '/examples/data/list/users/user-1-skills.jsonld',
          },
        },
        {
          '@id': '/examples/data/list/users/users.jsonld',
          '@type': 'http://www.w3.org/ns/ldp#Container',
          'http://www.w3.org/ns/auth/acl#accessControl': 'view',
          'http://www.w3.org/ns/ldp#contains': {
            '@id': '/examples/data/list/users/user-1.jsonld',
          },
        },
      ]);
    });
  });
});
