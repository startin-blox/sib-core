/**
 * Index search of the store: an index which is missing at any level, an exact
 * value, and a value with an accent.
 */

const DATA = 'http://0.0.0.0:3000/examples/data/ai/cypress';
const ROOT_INDEX = `${DATA}/3DObjects-index.jsonld`;
const TITLE_INDEX = `${DATA}/3DObjects-title-index.jsonld`;
const COUNTRY_INDEX = `${DATA}/3DObjects-country-index.jsonld`;
const CAS_INDEX = `${DATA}/titles/cas.jsonld`;
const RDF_TYPE = 'tc:3DObject';

/** The answer of a server which has no index at that address. */
const NOT_FOUND = { statusCode: 404, body: { detail: 'Not found.' } };

/** How long a query may take before it is one which waits forever. */
const NEVER_MS = 15000;

type Settled = { value?: any[]; error?: any; never?: boolean };

/** What a query gives: its resources, its error, or nothing at all. */
const settle = (query: Promise<any[]>): Promise<Settled> =>
  Promise.race([
    query.then(
      value => ({ value }),
      (error: any) => ({ error }),
    ),
    new Promise<Settled>(resolve =>
      setTimeout(() => resolve({ never: true }), NEVER_MS),
    ),
  ]);

const ids = async (resources: any[]): Promise<string[]> => {
  const values: string[] = [];
  for (const resource of resources) values.push(await resource['@id']);
  return values.sort();
};

const object = (number: string) => `${DATA}/3DObjects/${number}.jsonld`;
const objects = (numbers: string[]) => numbers.map(object).sort();

/** What the `cas` prefix finds. */
const CASTLES = objects([
  '106',
  '111',
  '117',
  '131',
  '132',
  '134',
  '135',
  '143',
  '144',
]);

const titles = (win: any, value: string, dataSrcIndex = ROOT_INDEX) =>
  win.sibStore.queryIndex({
    dataSrcIndex,
    dataRdfType: RDF_TYPE,
    filterValues: { 'tc:title': { value } },
  });

const countries = (win: any, value: string) =>
  win.sibStore.queryIndex({
    dataSrcIndex: ROOT_INDEX,
    dataRdfType: RDF_TYPE,
    filterValues: { 'tc:country': { value } },
    exactMatchMapping: { 'tc:country': true },
  });

/** The query must fail, with the address and the status of what is missing. */
const expectMissing = (settled: Settled, address: string, status: number) => {
  expect(settled.never, 'the query answers').to.equal(undefined);
  expect(settled.error, 'the query fails').to.be.an('error');
  expect(settled.error.message).to.contain(address);
  expect(settled.error.message).to.contain(String(status));
  expect(settled.value, 'the query gives no resource').to.equal(undefined);
};

describe('index search', { testIsolation: false }, function () {
  this.beforeAll('visit', () => {
    cy.visit('/examples/e2e/store.html');
  });

  describe('a missing index', () => {
    it('fails when the answer is a 404 with an empty body', () => {
      const address = `${DATA}/missing-empty.jsonld`;
      cy.intercept('GET', address, { statusCode: 404, body: '' });
      cy.window().then(async (win: any) => {
        expectMissing(await settle(titles(win, 'cas', address)), address, 404);
      });
    });

    it('fails when the answer is a 404 with a JSON body', () => {
      const address = `${DATA}/missing-json.jsonld`;
      cy.intercept('GET', address, NOT_FOUND);
      cy.window().then(async (win: any) => {
        expectMissing(await settle(titles(win, 'cas', address)), address, 404);
      });
    });

    it('fails when the answer is a 404 with an HTML page', () => {
      const address = `${DATA}/missing-html.jsonld`;
      cy.intercept('GET', address, {
        statusCode: 404,
        headers: { 'content-type': 'text/html' },
        body: '<!DOCTYPE html><html><body><pre>Cannot GET</pre></body></html>',
      });
      cy.window().then(async (win: any) => {
        expectMissing(await settle(titles(win, 'cas', address)), address, 404);
      });
    });

    it('fails when the answer is a 403', () => {
      const address = `${DATA}/forbidden.jsonld`;
      cy.intercept('GET', address, {
        statusCode: 403,
        body: { detail: 'Forbidden.' },
      });
      cy.window().then(async (win: any) => {
        expectMissing(await settle(titles(win, 'cas', address)), address, 403);
      });
    });

    it('answers the indexes which are there', () => {
      cy.window().then(async (win: any) => {
        const settled = await settle(titles(win, 'cas'));
        expect(settled.never).to.equal(undefined);
        expect(settled.error).to.equal(undefined);
        expect(await ids(settled.value as any[])).to.deep.equal(
          objects([
            '106',
            '111',
            '117',
            '131',
            '132',
            '134',
            '135',
            '143',
            '144',
          ]),
        );
      });
    });

    it('fails when the only sub-index it needs is missing', () => {
      cy.intercept('GET', TITLE_INDEX, NOT_FOUND);
      cy.window().then(async (win: any) => {
        expectMissing(await settle(titles(win, 'cas')), TITLE_INDEX, 404);
      });
    });

    it('fails when the only final index it needs is missing', () => {
      cy.intercept('GET', CAS_INDEX, NOT_FOUND);
      cy.window().then(async (win: any) => {
        expectMissing(await settle(titles(win, 'cas')), CAS_INDEX, 404);
      });
    });

    it('fails when the only final index it needs cannot be read', () => {
      cy.intercept('GET', CAS_INDEX, {
        statusCode: 200,
        headers: { 'content-type': 'text/html' },
        body: '<!DOCTYPE html><html><body>Please log in</body></html>',
      });
      cy.window().then(async (win: any) => {
        expectMissing(await settle(titles(win, 'cas')), CAS_INDEX, 200);
      });
    });

    describe('among several which match', () => {
      const TWO_INDEX = `${DATA}/two-title-index.jsonld`;
      const SECOND_INDEX = `${DATA}/titles/second.jsonld`;
      const entry = (id: string, subIndex: string) => ({
        '@id': `${TWO_INDEX}#${id}`,
        '@type': 'idx:IndexEntry',
        'idx:hasShape': {
          '@type': 'sh:NodeShape',
          'sh:closed': 'false',
          'sh:property': [
            { 'sh:path': 'rdf:type', 'sh:hasValue': { '@id': RDF_TYPE } },
            { 'sh:path': 'tc:title', 'sh:pattern': 'cas.*' },
          ],
        },
        'idx:hasSubIndex': subIndex,
      });

      /** An index with two final indexes for the same prefix. */
      const twoFinalIndexes = (second: any) => {
        cy.intercept('GET', TWO_INDEX, {
          headers: { 'content-type': 'application/ld+json' },
          body: {
            '@context': 'https://cdn.startinblox.com/owl/context-bis.jsonld',
            '@graph': [
              { '@type': 'idx:Index', '@id': TWO_INDEX },
              entry('first', CAS_INDEX),
              entry('second', SECOND_INDEX),
            ],
          },
        });
        cy.intercept('GET', SECOND_INDEX, second).as('second');
      };

      const answers: [string, any][] = [
        ['missing', NOT_FOUND],
        ['forbidden', { statusCode: 403, body: '' }],
        ['not JSON-LD', { statusCode: 200, body: '<!DOCTYPE html><html>' }],
      ];
      for (const [name, answer] of answers) {
        it(`keeps the results of the others when one is ${name}`, () => {
          twoFinalIndexes(answer);
          cy.window().then(async (win: any) => {
            const warn = cy.spy(win.console, 'warn');
            const settled = await settle(titles(win, 'cas', TWO_INDEX));
            expect(settled.never, 'the query answers').to.equal(undefined);
            expect(settled.error).to.equal(undefined);
            expect(await ids(settled.value as any[])).to.deep.equal(CASTLES);
            const warnings = warn.args.map(args => args.join(' ')).join('\n');
            warn.restore();
            expect(warnings).to.contain('incomplete');
            expect(warnings).to.contain(SECOND_INDEX);
          });
          cy.get('@second.all').should('have.length.at.least', 1);
        });
      }

      it('fails when none of them can be read', () => {
        twoFinalIndexes(NOT_FOUND);
        cy.intercept('GET', CAS_INDEX, NOT_FOUND);
        cy.window().then(async (win: any) => {
          const settled = await settle(titles(win, 'cas', TWO_INDEX));
          expectMissing(settled, CAS_INDEX, 404);
        });
      });
    });

    it('fails the conjunction of a good index and a missing one', () => {
      cy.intercept('GET', COUNTRY_INDEX, NOT_FOUND);
      cy.window().then(async (win: any) => {
        const settled = await settle(
          win.sibStore.queryIndexConjunction({
            dataSrcIndex: ROOT_INDEX,
            dataRdfType: RDF_TYPE,
            filterValues: {
              'tc:title': { value: 'cas' },
              'tc:country': { value: 'Slovakia' },
            },
            exactMatchMapping: { 'tc:country': true },
            useConjunction: true,
          }),
        );
        expectMissing(settled, COUNTRY_INDEX, 404);
      });
    });

    it('does not fail a query which reads another index', () => {
      const address = `${DATA}/another-missing.jsonld`;
      cy.intercept('GET', address, NOT_FOUND);
      cy.window().then(async (win: any) => {
        // Both queries read their indexes at the same time.
        const missing = settle(titles(win, 'cas', address));
        const good = settle(titles(win, 'cas'));

        expectMissing(await missing, address, 404);
        const settled = await good;
        expect(settled.never).to.equal(undefined);
        expect(settled.error).to.equal(undefined);
        expect(await ids(settled.value as any[])).to.deep.equal(
          objects([
            '106',
            '111',
            '117',
            '131',
            '132',
            '134',
            '135',
            '143',
            '144',
          ]),
        );
      });
    });
  });

  describe('an exact value', () => {
    const SLOVAKIA = objects(['117', '131', '146']);
    const CROATIA = objects(['100', '102', '108', '128', '149']);
    const SLOVENIA = objects(['111', '141', '142', '143']);

    const found = async (win: any, value: string): Promise<string[]> => {
      const settled = await settle(countries(win, value));
      expect(settled.never, 'the query answers').to.equal(undefined);
      expect(settled.error).to.equal(undefined);
      return ids(settled.value as any[]);
    };

    it('is found as it is given when the index holds a capital', () => {
      cy.window().then(async (win: any) => {
        // The index holds `Croatia`.
        expect(await found(win, 'Croatia')).to.deep.equal(CROATIA);
      });
    });

    it('is not found when the index holds another case', () => {
      cy.window().then(async (win: any) => {
        // The index holds `Croatia`: neither what is given nor lower case.
        expect(await found(win, 'croatia')).to.deep.equal([]);
        expect(await found(win, 'CROATIA')).to.deep.equal([]);
      });
    });

    it('is found as it is given when the index holds lower case', () => {
      cy.window().then(async (win: any) => {
        // The index holds `slovakia`.
        expect(await found(win, 'Slovakia')).to.deep.equal(SLOVAKIA);
      });
    });

    it('is found in lower case when the index holds lower case', () => {
      cy.window().then(async (win: any) => {
        expect(await found(win, 'slovakia')).to.deep.equal(SLOVAKIA);
      });
    });

    it('is found whatever the case it is given in', () => {
      cy.window().then(async (win: any) => {
        expect(await found(win, 'SLOVAKIA')).to.deep.equal(SLOVAKIA);
      });
    });

    it('does not find a value which is only similar', () => {
      cy.window().then(async (win: any) => {
        expect(await found(win, 'Slovak')).to.deep.equal([]);
        expect(await found(win, 'Croat')).to.deep.equal([]);
        expect(await found(win, 'Sloveni')).to.deep.equal([]);
      });
    });

    it('does not mix up the values which start alike', () => {
      cy.window().then(async (win: any) => {
        expect(await found(win, 'Slovenia')).to.deep.equal(SLOVENIA);
        expect(await found(win, 'Slovakia')).to.deep.equal(SLOVAKIA);
      });
    });
  });

  describe('a value with an accent', () => {
    it('keeps the accent in the prefix', () => {
      cy.window().then(async (win: any) => {
        const settled = await settle(titles(win, 'Cēsis Castle'));
        expect(settled.never, 'the query answers').to.equal(undefined);
        expect(settled.error).to.equal(undefined);
        // The index holds a `cēs.*` entry, and no `sis.*` one.
        expect(await ids(settled.value as any[])).to.deep.equal(
          objects(['134']),
        );
      });
    });

    it('finds nothing without the accent of the index', () => {
      cy.window().then(async (win: any) => {
        const settled = await settle(titles(win, 'Cesis Castle'));
        expect(settled.never, 'the query answers').to.equal(undefined);
        expect(settled.error).to.equal(undefined);
        expect(settled.value).to.deep.equal([]);
      });
    });

    it('does not change the prefix of a value without accent', () => {
      cy.window().then(async (win: any) => {
        const settled = await settle(titles(win, 'castle (medieval)'));
        expect(settled.never, 'the query answers').to.equal(undefined);
        expect(settled.error).to.equal(undefined);
        expect(await ids(settled.value as any[])).to.deep.equal(
          objects([
            '106',
            '111',
            '117',
            '131',
            '132',
            '134',
            '135',
            '143',
            '144',
          ]),
        );
      });
    });
  });
});
