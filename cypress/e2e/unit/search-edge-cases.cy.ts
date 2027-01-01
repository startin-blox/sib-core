/**
 * The search providers of the store with what they are given and what they
 * are answered: the catalogue which refuses a query, the index which is
 * discovered through a profile, given as data, or which has no source, and
 * the targets which cannot be read.
 */
import { registerContext } from '../../../src/libs/store/contexts/index.ts';
import { FederatedCatalogueSearchProvider } from '../../../src/libs/store/search/FederatedCatalogueSearchProvider.ts';
import { SolidIndexingSearchProvider } from '../../../src/libs/store/search/SolidIndexingSearchProvider.ts';

const json = (body: unknown, status = 200, statusText = '') =>
  new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'content-type': 'application/json' },
  });

/** What a promise gives: its value, or its error. */
const settled = <T>(promise: Promise<T>) =>
  promise.then(
    value => ({ value, error: undefined }),
    (error: any) => ({ value: undefined, error }),
  );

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

describe('FederatedCatalogueSearchProvider', () => {
  const endpoint = 'https://catalogue.example';
  const rdfType = 'https://example.org/Thing';

  /** The catalogue answers `answer` to every request, and keeps them. */
  function catalogueOf(answer: (url: string) => Response | Promise<Response>) {
    const requests: { url: string; init: RequestInit }[] = [];
    const original = window.fetch;
    window.fetch = (input, init) => {
      requests.push({ url: String(input), init: init ?? {} });
      return Promise.resolve(answer(String(input)));
    };
    return {
      requests,
      restore: () => {
        window.fetch = original;
      },
    };
  }

  const statement = (text: string) => text.replace(/\s+/g, ' ').trim();
  /** The body of a request, whose statement is on one line. */
  const bodyOf = (request: { init: RequestInit }) => {
    const body = JSON.parse(String(request.init.body));
    return { ...body, statement: statement(body.statement) };
  };

  const options = (filterValues: object, exactMatchMapping?: object) =>
    ({
      dataRdfType: rdfType,
      filterValues,
      exactMatchMapping,
    }) as any;

  it('asks the catalogue with an OpenCypher query and gives its items', () => {
    cy.wrap(null).then(async () => {
      const items = [{ '@id': 'https://example.org/1' }];
      const catalogue = catalogueOf(() => json({ items, totalCount: 1 }));
      try {
        const provider = new FederatedCatalogueSearchProvider({
          endpoint,
          headers: { 'X-Tenant': 'acme' },
        });

        expect(
          await provider.query(options({ name: { value: 'Ada' } })),
        ).to.deep.equal(items);

        expect(catalogue.requests).to.have.length(1);
        const [request] = catalogue.requests;
        expect(request.url).to.equal(
          `${endpoint}/query?queryLanguage=OpenCypher&timeout=5&withTotalCount=true`,
        );
        expect(request.init.method).to.equal('POST');
        expect(request.init.headers).to.deep.equal({
          'Content-Type': 'application/json',
          'X-Tenant': 'acme',
        });
        expect(bodyOf(request)).to.deep.equal({
          statement: statement(`
            MATCH (n)
            WHERE n.type = $rdfType AND n.name CONTAINS $searchValue
            RETURN n
          `),
          parameters: { rdfType, searchValue: 'Ada' },
        });
      } finally {
        catalogue.restore();
      }
    });
  });

  it('asks for an exact value with an equality', () => {
    cy.wrap(null).then(async () => {
      const catalogue = catalogueOf(() => json({ items: [] }));
      try {
        const provider = new FederatedCatalogueSearchProvider({ endpoint });
        await provider.query(
          options({ 'schema:name': { value: 'Ada' } }, { 'schema:name': true }),
        );

        const body = bodyOf(catalogue.requests[0]);
        expect(statement(body.statement)).to.equal(
          'MATCH (n) WHERE n.type = $rdfType AND n.schema:name = $searchValue RETURN n',
        );
        expect(body.parameters).to.deep.equal({
          rdfType,
          searchValue: 'Ada',
        });
      } finally {
        catalogue.restore();
      }
    });
  });

  it('asks with a SPARQL query when it is the language of the catalogue', () => {
    cy.wrap(null).then(async () => {
      const catalogue = catalogueOf(() => json({ items: [] }));
      try {
        const provider = new FederatedCatalogueSearchProvider({
          endpoint,
          queryLanguage: 'SPARQL',
          timeout: 10,
          withTotalCount: false,
        });
        await provider.query(options({ name: { value: 'Ada' } }));
        await provider.query(
          options({ 'schema:name': { value: 'Ada' } }, { 'schema:name': true }),
        );

        expect(catalogue.requests[0].url).to.equal(
          `${endpoint}/query?queryLanguage=SPARQL&timeout=10&withTotalCount=false`,
        );
        const [contains, equals] = catalogue.requests.map(bodyOf);
        expect(statement(contains.statement)).to.contain(
          'SELECT ?subject ?predicate ?object WHERE { ?subject rdf:type <https://example.org/Thing> . ?subject <rdfs:name> ?value . FILTER(CONTAINS(LCASE(?value), LCASE("Ada"))) ?subject ?predicate ?object . }',
        );
        // A SPARQL query takes no parameter
        expect(contains.parameters).to.equal(undefined);
        expect(statement(equals.statement)).to.contain(
          '?subject <schema:name> ?value . FILTER(?value = "Ada")',
        );
      } finally {
        catalogue.restore();
      }
    });
  });

  it('asks for every field of a conjunction with OpenCypher', () => {
    cy.wrap(null).then(async () => {
      const catalogue = catalogueOf(() => json({ items: [] }));
      try {
        const provider = new FederatedCatalogueSearchProvider({ endpoint });
        await provider.queryConjunction(
          options(
            { name: { value: 'Ada' }, city: { value: 'Paris' } },
            { city: true },
          ),
        );

        expect(bodyOf(catalogue.requests[0])).to.deep.equal({
          statement: statement(`
            MATCH (n)
            WHERE n.type = $rdfType AND n.name CONTAINS $searchValue0 AND n.city = $searchValue1
            RETURN n
          `),
          parameters: {
            rdfType,
            searchValue0: 'Ada',
            searchValue1: 'Paris',
          },
        });
      } finally {
        catalogue.restore();
      }
    });
  });

  it('asks for every field of a conjunction with SPARQL', () => {
    cy.wrap(null).then(async () => {
      const catalogue = catalogueOf(() => json({ items: [] }));
      try {
        const provider = new FederatedCatalogueSearchProvider({
          endpoint,
          queryLanguage: 'SPARQL',
        });
        await provider.queryConjunction(
          options(
            { name: { value: 'Ada' }, city: { value: 'Paris' } },
            { city: true },
          ),
        );

        expect(statement(bodyOf(catalogue.requests[0]).statement)).to.contain(
          'SELECT ?subject ?predicate ?object WHERE { ?subject rdf:type <https://example.org/Thing> . ?subject <rdfs:name> ?value0 . ?subject <rdfs:city> ?value1 . FILTER(CONTAINS(LCASE(?value0), LCASE("Ada"))) FILTER(?value1 = "Paris") ?subject ?predicate ?object . }',
        );
      } finally {
        catalogue.restore();
      }
    });
  });

  it('sends nothing for a conjunction without a field', () => {
    cy.wrap(null).then(async () => {
      const catalogue = catalogueOf(() => json({ items: [] }));
      try {
        const provider = new FederatedCatalogueSearchProvider({ endpoint });

        expect(await provider.queryConjunction(options({}))).to.deep.equal([]);
        expect(catalogue.requests).to.have.length(0);
      } finally {
        catalogue.restore();
      }
    });
  });

  for (const [status, statusText] of [
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [500, 'Internal Server Error'],
  ] as const) {
    it(`fails with the status of a catalogue which answers ${status}`, () => {
      cy.wrap(null).then(async () => {
        const catalogue = catalogueOf(() =>
          json({ detail: statusText }, status, statusText),
        );
        try {
          const provider = new FederatedCatalogueSearchProvider({ endpoint });
          const filters = { name: { value: 'Ada' } };

          const query = await recorded('error', () =>
            settled(provider.query(options(filters))),
          );
          const conjunction = await recorded('error', () =>
            settled(provider.queryConjunction(options(filters))),
          );

          expect(query[0][1].message).to.equal(
            `Query failed: ${status} ${statusText}`,
          );
          expect(conjunction[0][1].message).to.equal(
            `Query failed: ${status} ${statusText}`,
          );
          expect(catalogue.requests).to.have.length(2);
        } finally {
          catalogue.restore();
        }
      });
    });
  }

  it('searches across the servers of the catalogue', () => {
    cy.wrap(null).then(async () => {
      const items = [{ '@id': 'https://example.org/1' }];
      const catalogue = catalogueOf(url =>
        url.endsWith('/query/search')
          ? json({ items, totalCount: 1 })
          : json({ detail: 'Forbidden.' }, 403, 'Forbidden'),
      );
      try {
        const provider = new FederatedCatalogueSearchProvider({
          endpoint,
          headers: { 'X-Tenant': 'acme' },
        });

        const results = await provider.querySearch({
          statement: 'MATCH (n) RETURN n',
          parameters: { limit: 10 },
          servers: ['https://one.example', 'https://two.example'],
        });
        expect(results).to.deep.equal({ items, totalCount: 1 });
        expect(catalogue.requests[0].url).to.equal(`${endpoint}/query/search`);
        expect(bodyOf(catalogue.requests[0])).to.deep.equal({
          statement: 'MATCH (n) RETURN n',
          parameters: { limit: 10 },
          servers: ['https://one.example', 'https://two.example'],
          queryLanguage: 'OpenCypher',
          timeout: 5,
        });

        // The statement chooses its language and its time limit
        await provider.querySearch({
          statement: 'SELECT * WHERE { ?s ?p ?o }',
          queryLanguage: 'SPARQL',
          timeout: 30,
        });
        expect(bodyOf(catalogue.requests[1])).to.deep.equal({
          statement: 'SELECT * WHERE { ?s ?p ?o }',
          queryLanguage: 'SPARQL',
          timeout: 30,
        });

        expect(catalogue.requests).to.have.length(2);
      } finally {
        catalogue.restore();
      }
    });
  });

  it('fails when a search across the servers is refused', () => {
    cy.wrap(null).then(async () => {
      const catalogue = catalogueOf(() =>
        json({ detail: 'Forbidden.' }, 403, 'Forbidden'),
      );
      try {
        const provider = new FederatedCatalogueSearchProvider({ endpoint });

        const result = await settled(
          provider.querySearch({ statement: 'MATCH (n) RETURN n' }),
        );

        expect(result.error).to.be.instanceOf(Error);
        expect(result.error.message).to.equal(
          'Federated search failed: 403 Forbidden',
        );
      } finally {
        catalogue.restore();
      }
    });
  });

  it('tells a URL from anything else', () => {
    cy.wrap(null).then(() => {
      const provider = new FederatedCatalogueSearchProvider({ endpoint });

      expect(provider.isValidUrl(`${endpoint}/query`)).to.equal(true);
      expect(provider.isValidUrl('not a url')).to.equal(false);
      expect(provider.isValidUrl('')).to.equal(false);
      expect(provider.isValidUrl(undefined as any)).to.equal(false);
    });
  });
});

describe('SolidIndexingSearchProvider', () => {
  const search = 'https://search.example';
  const ROOT = `${search}/index.jsonld`;
  const FINAL = `${search}/titles/cas.jsonld`;
  const PROFILE = `${search}/profile`;
  const TYPE_INDEX = `${search}/type-index`;
  const ME = `${search}/me`;
  const TYPE = 'tc:Thing';
  const TARGETS = [`${search}/things/1`, `${search}/things/2`];
  const INDEX_CONTEXT = 'https://cdn.startinblox.com/owl/context-bis.jsonld';

  // The indexes are read without the network
  before(() =>
    registerContext(INDEX_CONTEXT, {
      '@context': {
        idx: 'https://ns.inria.fr/idx/terms#',
        sh: 'http://www.w3.org/ns/shacl#',
        rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
        tc: 'https://cdn.startinblox.com/owl/tems.jsonld#',
        'sh:path': { '@type': '@id' },
        'idx:hasShape': { '@type': '@id' },
        'idx:hasSubIndex': { '@type': '@id' },
        'idx:hasTarget': { '@type': '@id' },
      },
    }),
  );

  /** The index which leads to the final index of the titles. */
  const rootIndex = {
    '@context': INDEX_CONTEXT,
    '@graph': [
      { '@type': 'idx:Index', '@id': ROOT },
      {
        '@id': `${ROOT}#titles`,
        '@type': 'idx:IndexEntry',
        'idx:hasShape': {
          '@type': 'sh:NodeShape',
          'sh:closed': 'false',
          'sh:property': [
            { 'sh:path': 'rdf:type', 'sh:hasValue': { '@id': TYPE } },
            { 'sh:path': 'tc:title', 'sh:pattern': 'cas.*' },
          ],
        },
        'idx:hasSubIndex': FINAL,
      },
    ],
  };

  /** The index which holds the targets whose title starts with `cas`. */
  const finalIndex = {
    '@context': INDEX_CONTEXT,
    '@graph': [
      { '@type': 'idx:Index', '@id': FINAL },
      {
        '@id': `${FINAL}#shape`,
        '@type': 'sh:NodeShape',
        'sh:closed': 'false',
        'sh:property': [
          { 'sh:path': 'rdf:type', 'sh:hasValue': { '@id': TYPE } },
          { 'sh:path': 'tc:title', 'sh:pattern': 'cas.*' },
        ],
      },
      ...TARGETS.map((target, number) => ({
        '@id': `${FINAL}#${number}`,
        '@type': 'idx:IndexEntry',
        'idx:hasShape': `${FINAL}#shape`,
        'idx:hasTarget': target,
      })),
    ],
  };

  const profile = {
    '@graph': [
      {
        '@id': PROFILE,
        '@type': 'foaf:PersonalProfileDocument',
        'foaf:primaryTopic': ME,
      },
      { '@id': ME, 'solid:publicTypeIndex': TYPE_INDEX },
    ],
  };

  const typeIndex = {
    '@graph': [
      { '@id': `${TYPE_INDEX}#person`, 'solid:forClass': 'foaf:Person' },
      {
        '@id': `${TYPE_INDEX}#index`,
        'solid:forClass': 'idx:Index',
        'solid:instance': ROOT,
      },
    ],
  };

  type Document = object | Response;
  type Target = { id: string; headers?: Record<string, string> };

  /** A search which reads its documents in `documents` and its targets with `read`. */
  function searchOf(
    documents: Record<string, Document>,
    read: (id: string) => Promise<any> = async id => ({ '@id': id }),
  ) {
    const asked: { url: string; headers: any }[] = [];
    const targets: Target[] = [];
    const store = {
      headers: { Accept: 'application/ld+json' },
      fetchAuthn: (url: string, init: RequestInit) => {
        // An index given as data is read from its own address
        if (url.startsWith('data:')) return fetch(url);
        asked.push({ url: String(url), headers: init.headers });
        const document = documents[String(url)];
        return Promise.resolve(
          document === undefined
            ? new Response('Not found', {
                status: 404,
                statusText: 'Not Found',
              })
            : document instanceof Response
              ? document
              : json(document),
        );
      },
    };
    const provider = new SolidIndexingSearchProvider((id, headers) => {
      targets.push({ id, headers });
      return read(id);
    }, store as any);
    return { provider, asked, targets };
  }

  const query = (options: object = {}) =>
    ({
      dataSrcIndex: ROOT,
      dataRdfType: TYPE,
      filterValues: { 'tc:title': { value: 'cas' } },
      ...options,
    }) as any;

  /** The addresses asked for. The search may read an index twice. */
  const urls = (asked: { url: string }[]) => [
    ...new Set(asked.map(request => request.url)),
  ];
  const ids = (resources: any[]) => resources.map(resource => resource['@id']);

  it('finds the targets of the final index of a title', () => {
    cy.wrap(null).then(async () => {
      const { provider, asked, targets } = searchOf({
        [ROOT]: rootIndex,
        [FINAL]: finalIndex,
      });

      const resources = await provider.query(query());

      expect(ids(resources)).to.deep.equal(TARGETS);
      expect(urls(asked)).to.deep.equal([ROOT, FINAL]);
      expect(targets).to.deep.equal(
        TARGETS.map(id => ({ id, headers: undefined })),
      );
    });
  });

  it('answers the identifiers only when asked to skip the resources', () => {
    cy.wrap(null).then(async () => {
      const { provider, asked, targets } = searchOf({
        [ROOT]: rootIndex,
        [FINAL]: finalIndex,
      });

      const resources = await provider.query(
        query({ skipResourceFetch: true }),
      );

      expect(resources).to.deep.equal(TARGETS.map(id => ({ '@id': id })));
      expect(targets).to.have.length(0);
      expect(urls(asked)).to.deep.equal([ROOT, FINAL]);
    });
  });

  it('sends the DSP headers it is given, and only them', () => {
    cy.wrap(null).then(async () => {
      const all = {
        agreementId: 'agreement',
        participantId: 'participant',
        consumerConnectorUrl: 'https://connector.example',
      };
      const { provider, asked, targets } = searchOf({
        [ROOT]: rootIndex,
        [FINAL]: finalIndex,
      });

      await provider.query(query({ dspHeaders: all }));
      const headers = {
        'DSP-AGREEMENT-ID': 'agreement',
        'DSP-PARTICIPANT-ID': 'participant',
        'DSP-CONSUMER-CONNECTORURL': 'https://connector.example',
      };
      expect(urls(asked)).to.deep.equal([ROOT, FINAL]);
      for (const request of asked) {
        expect(request.headers, request.url).to.deep.equal({
          Accept: 'application/ld+json',
          ...headers,
        });
      }
      expect(targets.map(target => target.headers)).to.deep.equal([
        headers,
        headers,
      ]);

      asked.length = 0;
      targets.length = 0;
      await provider.query(query({ dspHeaders: { participantId: 'other' } }));
      for (const request of asked) {
        expect(request.headers, request.url).to.deep.equal({
          Accept: 'application/ld+json',
          'DSP-PARTICIPANT-ID': 'other',
        });
      }
      expect(targets.map(target => target.headers)).to.deep.equal([
        { 'DSP-PARTICIPANT-ID': 'other' },
        { 'DSP-PARTICIPANT-ID': 'other' },
      ]);
    });
  });

  it('reads an index given as data, without asking for it', () => {
    cy.wrap(null).then(async () => {
      const { provider, asked } = searchOf({ [FINAL]: finalIndex });

      const resources = await provider.query(query({ indexData: rootIndex }));

      expect(ids(resources)).to.deep.equal(TARGETS);
      // Only the final index is asked for: the root one was given
      expect(urls(asked)).to.deep.equal([FINAL]);
    });
  });

  it('discovers the index through the profile of a user', () => {
    cy.wrap(null).then(async () => {
      const { provider, asked } = searchOf({
        [PROFILE]: profile,
        [TYPE_INDEX]: typeIndex,
        [ROOT]: rootIndex,
        [FINAL]: finalIndex,
      });

      const resources = await provider.query(
        query({ dataSrcIndex: undefined, dataSrcProfile: PROFILE }),
      );

      expect(ids(resources)).to.deep.equal(TARGETS);
      expect(urls(asked)).to.deep.equal([PROFILE, TYPE_INDEX, ROOT, FINAL]);
    });
  });

  it('fails with the address and the status of a profile which is refused', () => {
    cy.wrap(null).then(async () => {
      for (const status of [401, 403]) {
        const { provider, asked } = searchOf({
          [PROFILE]: json({ detail: 'No.' }, status),
        });

        const result = await settled(
          provider.query(
            query({ dataSrcIndex: undefined, dataSrcProfile: PROFILE }),
          ),
        );

        expect(result.error).to.be.instanceOf(Error);
        expect(result.error.message).to.equal(
          `Failed to discover index from profile: ${PROFILE} answered HTTP ${status}`,
        );
        expect(urls(asked)).to.deep.equal([PROFILE]);
      }
    });
  });

  it('fails with the address and the status of a type index which is refused', () => {
    cy.wrap(null).then(async () => {
      const { provider, asked } = searchOf({
        [PROFILE]: profile,
        [TYPE_INDEX]: json({ detail: 'No.' }, 403),
      });

      const result = await settled(
        provider.query(
          query({ dataSrcIndex: undefined, dataSrcProfile: PROFILE }),
        ),
      );

      expect(result.error.message).to.equal(
        `Failed to discover index from profile: ${TYPE_INDEX} answered HTTP 403`,
      );
      expect(urls(asked)).to.deep.equal([PROFILE, TYPE_INDEX]);
    });
  });

  it('fails when the profile has no type index', () => {
    cy.wrap(null).then(async () => {
      const { provider } = searchOf({
        [PROFILE]: { '@graph': [{ '@id': ME, 'foaf:name': 'Ada' }] },
      });

      const result = await settled(
        provider.query(
          query({ dataSrcIndex: undefined, dataSrcProfile: PROFILE }),
        ),
      );

      expect(result.error.message).to.equal(
        'Failed to discover index from profile: No publicTypeIndex found in profile',
      );
    });
  });

  it('fails when the type index has no index', () => {
    cy.wrap(null).then(async () => {
      const { provider } = searchOf({
        [PROFILE]: profile,
        [TYPE_INDEX]: {
          '@graph': [
            { '@id': `${TYPE_INDEX}#person`, 'solid:forClass': 'foaf:Person' },
          ],
        },
      });

      const result = await settled(
        provider.query(
          query({ dataSrcIndex: undefined, dataSrcProfile: PROFILE }),
        ),
      );

      expect(result.error.message).to.equal(
        'Failed to discover index from profile: No idx:Index instance found in publicTypeIndex',
      );
    });
  });

  it('answers nothing when it has no index to read', () => {
    cy.wrap(null).then(async () => {
      const { provider, asked } = searchOf({});

      const withoutSource = await recorded('warn', () =>
        provider.query(query({ dataSrcIndex: undefined })),
      );
      const withAnInvalidOne = await recorded('warn', () =>
        provider.query(query({ dataSrcIndex: 'not a url' })),
      );

      expect(withoutSource).to.have.length(1);
      expect(withoutSource[0][0]).to.contain(
        'Either dataSrcIndex, dataSrcProfile, or indexData must be specified',
      );
      expect(withAnInvalidOne).to.have.length(1);
      expect(withAnInvalidOne[0][0]).to.contain('Invalid index URI');
      expect(asked).to.have.length(0);
    });
  });

  it('leaves out a target which cannot be read', () => {
    cy.wrap(null).then(async () => {
      const { provider } = searchOf(
        { [ROOT]: rootIndex, [FINAL]: finalIndex },
        async id => (id === TARGETS[0] ? null : { '@id': id }),
      );

      let resources: any[] = [];
      const warnings = await recorded('warn', async () => {
        resources = await provider.query(query());
      });

      expect(ids(resources)).to.deep.equal([TARGETS[1]]);
      expect(warnings).to.have.length(1);
      expect(warnings[0][0]).to.contain('Could not fetch resource');
      expect(warnings[0][0]).to.contain(TARGETS[0]);
    });
  });

  it('leaves out a target whose read fails', () => {
    cy.wrap(null).then(async () => {
      const failure = new Error('The store is down.');
      const { provider, targets } = searchOf(
        { [ROOT]: rootIndex, [FINAL]: finalIndex },
        id =>
          id === TARGETS[0]
            ? Promise.reject(failure)
            : Promise.resolve({ '@id': id }),
      );

      let resources: any[] = [];
      const errors = await recorded('error', async () => {
        resources = await provider.query(query());
      });

      expect(ids(resources)).to.deep.equal([TARGETS[1]]);
      expect(targets).to.have.length(2);
      expect(errors).to.have.length(1);
      expect(errors[0][0]).to.contain('Error fetching resource');
      expect(errors[0][0]).to.contain(TARGETS[0]);
      expect(errors[0][1]).to.equal(failure);
    });
  });

  it('tells which source it can read an index from', () => {
    cy.wrap(null).then(() => {
      const { provider } = searchOf({});

      expect(provider.isValidUrl(`${search}/index.jsonld`)).to.equal(true);
      expect(provider.isValidUrl('index.jsonld')).to.equal(false);
      expect(provider.hasValidIndexUrl(query())).to.equal(true);
      expect(
        provider.hasValidIndexUrl(query({ dataSrcIndex: 'nope' })),
      ).to.equal(false);
      expect(
        provider.hasValidIndexUrl(
          query({ dataSrcIndex: undefined, dataSrcProfile: PROFILE }),
        ),
      ).to.equal(true);
      expect(
        provider.hasValidIndexSource(query({ dataSrcIndex: undefined })),
      ).to.equal(false);
      expect(
        provider.hasValidIndexSource(
          query({ dataSrcIndex: undefined, indexData: rootIndex }),
        ),
      ).to.equal(true);
    });
  });

  it('searches the name the index gives to a field', () => {
    cy.wrap(null).then(async () => {
      for (const [field, name, value, pattern] of [
        ['first_name', 'tc:firstName', 'Ada', 'ada.*'],
        // Only the last step of a path names the field
        ['contact.first_name', 'tc:firstName', 'Ada', 'ada.*'],
        // A prefixed name is kept as it is
        ['tc:home_town', 'tc:home_town', 'Paris', 'par.*'],
        // A value without a word of three letters gives its first characters
        ['tc:code', 'tc:code', 'a-b!', 'a-b.*'],
      ]) {
        const { provider } = searchOf({});
        const names: string[] = [];
        const generate = (provider as any).generateShapes.bind(provider);
        // A name without a prefix is not valid in the shapes: give it one
        (provider as any).generateShapes = (
          type: string,
          given: string,
          ...others: any[]
        ) => {
          const prefixed = given.includes(':') ? given : `tc:${given}`;
          names.push(prefixed);
          const shapes = generate(type, prefixed, ...others);
          expect(shapes.finalShape).to.contain(`sh:hasValue ${prefixed}`);
          expect(shapes.finalShape).to.contain(`sh:hasValue "${pattern}"`);
          return shapes;
        };

        await settled(
          provider.query(query({ filterValues: { [field]: { value } } })),
        );

        expect(names, field).to.deep.equal([name]);
      }
    });
  });

  it('generates shapes for an exact value, in both cases', () => {
    cy.wrap(null).then(() => {
      const { provider } = searchOf({});
      const exact = (provider as any).generateShapes(TYPE, 'name', 'Ada', {
        name: true,
      });

      expect(exact.finalShape).to.contain(
        '[ sh:or ( [ sh:path sh:pattern; sh:hasValue "Ada" ] [ sh:path sh:pattern; sh:hasValue "ada" ] ) ]',
      );
      // A value which is already in lower case is not repeated
      const lower = (provider as any).generateShapes(TYPE, 'name', 'ada', {
        name: true,
      });
      expect(lower.finalShape).to.contain(
        '[ sh:or ( [ sh:path sh:pattern; sh:hasValue "ada" ] ) ]',
      );
      // Another field keeps the pattern
      const other = (provider as any).generateShapes(TYPE, 'name', 'Ada', {
        city: true,
      });
      expect(other.finalShape).to.contain('sh:hasValue "ada.*"');
    });
  });
});
