/**
 * Prompt search: `dist/prompt-search.js`, against the example indexes of the
 * repository (`examples/data/ai/cypress`) and a fake `extract`.
 */

const DATA = 'http://0.0.0.0:3000/examples/data/ai/cypress';
const ROOT_INDEX = `${DATA}/3DObjects-index.jsonld`;
const TITLE_INDEX = `${DATA}/3DObjects-title-index.jsonld`;
const COUNTRY_INDEX = `${DATA}/3DObjects-country-index.jsonld`;
const MISSING_INDEX = `${DATA}/3DObjects-missing-index.jsonld`;
const RDF_TYPE = 'tc:3DObject';

/** The nine objects the `cas` entries of the title index point to. */
const CASTLES = [
  '106',
  '111',
  '117',
  '131',
  '132',
  '134',
  '135',
  '143',
  '144',
].map(number => `${DATA}/3DObjects/${number}.jsonld`);

/** The castles of Slovakia: the objects of both the `cas` and `slovakia` entries. */
const SLOVAK_CASTLES = [
  `${DATA}/3DObjects/117.jsonld`,
  `${DATA}/3DObjects/131.jsonld`,
];

const titleField = (index: string) => ({
  index,
  rdfType: RDF_TYPE,
  property: 'tc:title',
});
const countryField = (index: string) => ({
  index,
  rdfType: RDF_TYPE,
  property: 'tc:country',
  exact: true,
});

/** The fields of a prompt, read from a table instead of a model. */
const fakeExtract =
  (answers: Record<string, Record<string, string>>) =>
  (prompt: string): Record<string, string> =>
    answers[prompt] ?? {};

const ids = async (resources: any[]): Promise<string[]> => {
  const values: string[] = [];
  for (const resource of resources) values.push(await resource['@id']);
  return values.sort();
};

const createSearch = (
  win: any,
  answers: Record<string, Record<string, string>>,
  fields: Record<string, unknown>,
  store?: any,
) =>
  win.promptSearch.createPromptSearch({
    store: store ?? win.promptSearchStore,
    extract: fakeExtract(answers),
    fields,
  });

describe('prompt search', { testIsolation: false }, function () {
  this.beforeAll('visit', () => {
    cy.visit('/examples/e2e/prompt-search.html');
  });

  it('finds the resources of one field', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a castle': { title: 'castle' } },
        { title: titleField(TITLE_INDEX) },
      );

      const result = await search.search('a castle');

      expect(result.status).to.equal('results');
      expect(result.fields).to.deep.equal({ title: 'castle' });
      expect(result.unknownFields).to.deep.equal([]);
      expect(result.error).to.equal(undefined);
      expect(await ids(result.resources)).to.deep.equal([...CASTLES].sort());
      for (const resource of result.resources) {
        expect(await resource['tc:title']).to.match(/castle/i);
      }
    });
  });

  it('checks the whole value, whatever its case', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'A CASTLE': { title: 'CASTLE' } },
        { title: titleField(TITLE_INDEX) },
      );

      const result = await search.search('A CASTLE');

      expect(result.status).to.equal('results');
      expect(await ids(result.resources)).to.deep.equal([...CASTLES].sort());
    });
  });

  it('keeps only the resources that match both fields of one index', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a castle in Slovakia': { title: 'castle', country: 'Slovakia' } },
        {
          title: titleField(ROOT_INDEX),
          country: countryField(ROOT_INDEX),
        },
      );

      const result = await search.search('a castle in Slovakia');

      expect(result.status).to.equal('results');
      expect(result.fields).to.deep.equal({
        title: 'castle',
        country: 'Slovakia',
      });
      // Neither every castle nor everything in Slovakia.
      expect(await ids(result.resources)).to.deep.equal(
        [...SLOVAK_CASTLES].sort(),
      );
      for (const resource of result.resources) {
        expect(await resource['tc:title']).to.match(/castle/i);
        expect(await resource['tc:country']).to.equal('Slovakia');
      }
    });
  });

  it('keeps only the resources found by every query of two indexes', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a castle in Slovakia': { title: 'castle', country: 'Slovakia' } },
        {
          title: titleField(TITLE_INDEX),
          country: countryField(COUNTRY_INDEX),
        },
      );

      const result = await search.search('a castle in Slovakia');

      expect(result.status).to.equal('results');
      expect(await ids(result.resources)).to.deep.equal(
        [...SLOVAK_CASTLES].sort(),
      );
    });
  });

  it('drops the values that share only their first 3 letters', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a casket': { title: 'casket' } },
        { title: titleField(TITLE_INDEX) },
      );

      const result = await search.search('a casket');

      // The `cas` entries of the index answer, and none of them is a casket.
      expect(result.status).to.equal('no-result');
      expect(result.resources).to.deep.equal([]);
      expect(result.error).to.equal(undefined);
    });
  });

  it('reports the fields it has no configuration for', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a castle under CC0': { title: 'castle', licence: 'CC0' } },
        { title: titleField(TITLE_INDEX) },
      );

      const result = await search.search('a castle under CC0');

      expect(result.status).to.equal('results');
      expect(result.unknownFields).to.deep.equal(['licence']);
      expect(result.fields).to.deep.equal({ title: 'castle' });
      expect(await ids(result.resources)).to.deep.equal([...CASTLES].sort());
    });
  });

  it('reports a field it cannot search at all', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a CC0 licence': { licence: 'CC0' } },
        { title: titleField(TITLE_INDEX) },
      );

      const result = await search.search('a CC0 licence');

      expect(result.status).to.equal('no-result');
      expect(result.unknownFields).to.deep.equal(['licence']);
      expect(result.resources).to.deep.equal([]);
    });
  });

  it('tells a prompt without field from a search without result', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'something to read': {} },
        { title: titleField(TITLE_INDEX) },
      );

      const result = await search.search('something to read');

      expect(result.status).to.equal('no-field');
      expect(result.resources).to.deep.equal([]);
      expect(result.unknownFields).to.deep.equal([]);
      expect(result.error).to.equal(undefined);
    });
  });

  it('tells an index that fails from a search without result', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a castle': { title: 'castle' } },
        { title: titleField(MISSING_INDEX) },
      );

      const result = await search.search('a castle');

      expect(result.status).to.equal('error');
      expect(result.status).to.not.equal('no-result');
      expect(result.resources).to.deep.equal([]);
      expect(result.error).to.exist;
      expect(Object.prototype.toString.call(result.error)).to.equal(
        '[object Error]',
      );
    });
  });

  it('tells an index that fails when it is one of two fields', () => {
    cy.window().then(async (win: any) => {
      const search = createSearch(
        win,
        { 'a castle in Slovakia': { title: 'castle', country: 'Slovakia' } },
        {
          title: titleField(TITLE_INDEX),
          country: countryField(MISSING_INDEX),
        },
      );

      const result = await search.search('a castle in Slovakia');

      expect(result.status).to.equal('error');
      expect(result.resources).to.deep.equal([]);
      expect(result.error).to.exist;
      expect(Object.prototype.toString.call(result.error)).to.equal(
        '[object Error]',
      );
    });
  });

  it('searches the index with the first 3 letters, then checks the whole value', () => {
    cy.window().then(async (win: any) => {
      const queries: any[] = [];
      const store = {
        queryIndex: (options: any) => {
          queries.push(options);
          return Promise.resolve([
            { '@id': 'https://example.org/1', 'tc:title': 'Cēsis Castle' },
            { '@id': 'https://example.org/2', 'tc:title': 'Cascade' },
          ]);
        },
      };
      const search = createSearch(
        win,
        { 'a cesis castle': { title: 'Cesis Castle' } },
        {
          title: {
            index: 'https://example.org/index.jsonld',
            rdfType: RDF_TYPE,
            property: 'tc:title',
          },
        },
        store,
      );

      const result = await search.search('a cesis castle');

      expect(queries).to.have.length(1);
      expect(queries[0].dataSrcIndex).to.equal(
        'https://example.org/index.jsonld',
      );
      expect(queries[0].dataRdfType).to.equal(RDF_TYPE);
      expect(queries[0].filterValues['tc:title'].value).to.equal('ces');
      // Without regard to case or accents, and not `Cascade`.
      expect(await ids(result.resources)).to.deep.equal([
        'https://example.org/1',
      ]);
    });
  });

  it('asks an exact field for the whole value, and keeps the equal ones', () => {
    cy.window().then(async (win: any) => {
      const queries: any[] = [];
      const store = {
        queryIndex: (options: any) => {
          queries.push(options);
          return Promise.resolve([
            { '@id': 'https://example.org/1', 'tc:country': 'Slovakia' },
            { '@id': 'https://example.org/2', 'tc:country': 'Slovenia' },
          ]);
        },
      };
      const search = createSearch(
        win,
        { 'in slovakia': { country: 'SLOVAKIA' } },
        {
          country: {
            index: 'https://example.org/index.jsonld',
            rdfType: RDF_TYPE,
            property: 'tc:country',
            exact: true,
          },
        },
        store,
      );

      const result = await search.search('in slovakia');

      expect(queries).to.have.length(1);
      expect(queries[0].filterValues['tc:country'].value).to.equal('SLOVAKIA');
      expect(queries[0].exactMatchMapping).to.deep.equal({
        'tc:country': true,
      });
      expect(await ids(result.resources)).to.deep.equal([
        'https://example.org/1',
      ]);
    });
  });

  it('asks one index once, with a conjunction, when it covers both fields', () => {
    cy.window().then(async (win: any) => {
      const queries: any[] = [];
      const conjunctions: any[] = [];
      const store = {
        queryIndex: (options: any) => {
          queries.push(options);
          return Promise.resolve([]);
        },
        queryIndexConjunction: (options: any) => {
          conjunctions.push(options);
          return Promise.resolve([]);
        },
      };
      const search = createSearch(
        win,
        { 'a castle in Slovakia': { title: 'castle', country: 'Slovakia' } },
        {
          title: titleField('https://example.org/index.jsonld'),
          country: countryField('https://example.org/index.jsonld'),
        },
        store,
      );

      const result = await search.search('a castle in Slovakia');

      expect(queries).to.have.length(0);
      expect(conjunctions).to.have.length(1);
      expect(conjunctions[0].useConjunction).to.equal(true);
      expect(conjunctions[0].filterValues).to.deep.equal({
        'tc:title': { value: 'cas' },
        'tc:country': { value: 'Slovakia' },
      });
      expect(conjunctions[0].exactMatchMapping).to.deep.equal({
        'tc:country': true,
      });
      expect(result.status).to.equal('no-result');
    });
  });

  it('is built in its own entry, which index.js and store.js do not contain', () => {
    const script = `
      import { readFileSync } from "node:fs";
      const module_ = readFileSync("dist/prompt-search.js", "utf8");
      if (!module_.includes("createPromptSearch")) {
        throw new Error("dist/prompt-search.js exports no createPromptSearch");
      }
      for (const entry of ["dist/index.js", "dist/store.js"]) {
        const code = readFileSync(entry, "utf8");
        if (code.includes("createPromptSearch") || code.includes("prompt-search")) {
          throw new Error(entry + " contains the prompt search module");
        }
      }
    `;
    cy.exec(`node --input-type=module -e '${script}'`)
      .its('code')
      .should('equal', 0);
  });
});
