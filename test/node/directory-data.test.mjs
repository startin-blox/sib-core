// The generated data of the directory example and the local server which
// serves it. Run `npm run build` first, then `npm run test:node`.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { StoreService, StoreType, sibStore } from '@startinblox/core/store';
import {
  DEFAULT_SEED,
  DEFAULT_SIZES,
  buildDirectory,
  writeDirectory,
} from '../../examples/directory-data/generate.mjs';
import {
  CONNECTOR_PATH,
  startServer,
} from '../../examples/directory-data/server.mjs';

const SIZES = { organisations: 5, members: 18, offerings: 24, seed: 7 };
/** Sizes which are large enough for the unevenness of the values to show. */
const LARGE_SIZES = {
  organisations: 40,
  members: 400,
  offerings: 800,
  seed: 3,
};

/** The files of a directory generated in a directory of its own */
function writtenFiles(sizes) {
  const directory = mkdtempSync(join(tmpdir(), 'directory-data-'));
  const files = writeDirectory(buildDirectory(sizes), directory);
  return {
    files,
    read: () =>
      Object.fromEntries(
        Object.entries(files).map(([name, file]) => [
          name,
          readFileSync(file, 'utf8'),
        ]),
      ),
    clean: () => rmSync(directory, { recursive: true, force: true }),
  };
}

/** How many resources have each value of a property */
function occurrences(resources, property) {
  const counts = new Map();
  for (const value of resources.flatMap(resource => resource[property] ?? [])) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.values()].sort((a, b) => b - a);
}

/** The store which reads the answers of the dataspace connector of the server */
function connectorStore(base) {
  return StoreService.addStore('directory-connector', {
    type: StoreType.DataspaceConnector,
    endpoint: `${base}/management`,
    catalogEndpoint: `${base}${CONNECTOR_PATH}`,
    contractNegotiationEndpoint: `${base}/management/v3/contractnegotiations`,
    transferProcessEndpoint: `${base}/management/v3/transferprocesses`,
    authMethod: 'dsp-api-key',
    // The local connector checks nothing: this is a placeholder, not a key
    dspApiKey: 'not-a-secret',
    participantId: 'did:example:directory-consumer',
  });
}

describe('The generated data of the directory', () => {
  it('gives the same files for the same seed', () => {
    const first = writtenFiles(SIZES);
    const second = writtenFiles(SIZES);
    try {
      const files = first.read();
      assert.deepEqual(Object.keys(files), [
        'members',
        'organisations',
        'catalogue',
        'connector',
      ]);
      assert.deepEqual(second.read(), files);
    } finally {
      first.clean();
      second.clean();
    }
  });

  it('gives other files for another seed', () => {
    const first = writtenFiles(SIZES);
    const second = writtenFiles({ ...SIZES, seed: SIZES.seed + 1 });
    try {
      assert.notDeepEqual(second.read(), first.read());
    } finally {
      first.clean();
      second.clean();
    }
  });

  it('holds the sizes asked for, and a quarter of the offerings for the connector', () => {
    const directory = buildDirectory(SIZES);
    assert.equal(directory.organisations['ldp:contains'].length, 5);
    assert.equal(directory.members['ldp:contains'].length, 18);
    const offerings = [
      ...directory.catalogue['dcat:dataset'],
      ...directory.connector['dcat:dataset'],
    ];
    assert.equal(offerings.length, 24);
    assert.equal(directory.connector['dcat:dataset'].length, 6);
    // The offerings of the connector are not the ones of the catalogue
    const catalogueIds = new Set(
      directory.catalogue['dcat:dataset'].map(offering => offering['@id']),
    );
    for (const dataset of directory.connector['dcat:dataset']) {
      assert.equal(catalogueIds.has(dataset['@id']), false);
    }

    const defaults = buildDirectory({ ...DEFAULT_SIZES, seed: DEFAULT_SEED });
    assert.equal(defaults.organisations['ldp:contains'].length, 200);
    assert.equal(defaults.members['ldp:contains'].length, 2000);
    assert.equal(defaults.catalogue['dcat:dataset'].length, 3750);
    assert.equal(defaults.connector['dcat:dataset'].length, 1250);
  });

  it('offers each of its offerings by an organisation', () => {
    const directory = buildDirectory(SIZES);
    const organisations = new Set(
      directory.organisations['ldp:contains'].map(
        organisation => organisation['@id'],
      ),
    );
    const offerings = [
      ...directory.catalogue['dcat:dataset'].map(offering => ({
        provider: offering['dct:publisher'],
        title: offering['dct:title'],
      })),
      ...directory.connector['dcat:dataset'].map(dataset => ({
        provider: dataset['dcterms:publisher'],
        title: dataset['dcterms:title'],
      })),
    ];
    for (const offering of offerings) {
      assert.equal(typeof offering.title, 'string');
      assert.ok(organisations.has(offering.provider['@id']));
    }
    // The members of the organisations are spread unevenly
    const membersOf = directory.members['ldp:contains'].map(
      member => member.organisation['@id'],
    );
    assert.ok(new Set(membersOf).size < membersOf.length);
  });

  it('spreads its values unevenly, with accents, long texts and missing values', () => {
    const directory = buildDirectory(LARGE_SIZES);
    const members = directory.members['ldp:contains'];
    const organisations = directory.organisations['ldp:contains'];
    const offerings = directory.catalogue['dcat:dataset'];

    // Some skills and categories are common, others rare
    const skills = occurrences(members, 'skills');
    const categories = occurrences(offerings, 'category');
    assert.ok(skills[0] > 3 * skills.at(-1), `skills: ${skills}`);
    assert.ok(
      categories[0] > 3 * categories.at(-1),
      `categories: ${categories}`,
    );

    // Some values are missing, which the data must survive
    for (const member of members) {
      assert.equal(typeof member['foaf:name'], 'string');
      assert.ok(member.organisation['@id']);
    }
    assert.ok(members.some(member => member.city === undefined));
    assert.ok(members.some(member => member.skills === undefined));
    assert.ok(members.some(member => member.email === undefined));
    assert.ok(members.some(member => member.description === undefined));
    assert.ok(
      organisations.some(organisation => organisation.city === undefined),
    );
    assert.ok(
      organisations.some(organisation => organisation.sector === undefined),
    );
    assert.ok(
      offerings.some(offering => offering['dct:description'] === undefined),
    );
    assert.ok(
      offerings.some(offering => offering['dcat:keyword'] === undefined),
    );
    assert.ok(offerings.some(offering => offering['dct:issued'] === undefined));

    // Most texts are short, some are long
    const texts = [
      ...members.map(member => member.description),
      ...offerings.map(offering => offering['dct:description']),
    ].filter(Boolean);
    assert.ok(
      texts.filter(text => text.length < 200).length > texts.length / 2,
    );
    assert.ok(texts.some(text => text.length > 300));

    // Accents, and no address outside of example.org
    assert.ok(
      members.some(member => /[^\p{ASCII}]/u.test(member['foaf:name'])),
    );
    assert.ok(members.some(member => /[^\p{ASCII}]/u.test(member.city ?? '')));
    for (const resource of [...members, ...organisations]) {
      if (resource.email) assert.match(resource.email, /@example\.org$/);
      if (resource.website)
        assert.match(resource.website, /^https:\/\/example\.org\//);
    }

    // No photo
    const properties = [...members, ...organisations, ...offerings].flatMap(
      resource => Object.keys(resource),
    );
    assert.deepEqual(
      properties.filter(name => /photo|image|img|depiction|logo/i.test(name)),
      [],
    );
  });
});

describe('The local server of the directory', () => {
  let server;
  let base;
  let reference;

  before(async () => {
    server = await startServer(SIZES);
    base = server.url;
    reference = server.directory;
  });

  after(() => server.close());

  beforeEach(async () => {
    await sibStore.cache.clear();
  });

  it('loads the members, and follows one to its organisation', async () => {
    const container = await sibStore.getData(`${base}/members/`);
    const members = await container['listPredicate'];
    const expected = reference.members['ldp:contains'];
    assert.equal(members.length, SIZES.members);
    assert.deepEqual(
      members.map(member => member['@id']),
      expected.map(member => member['@id']),
    );

    const [first] = expected;
    const [member] = members;
    assert.equal(await member['foaf:name'], first['foaf:name']);
    // A member which is read alone is served by the server too
    const alone = await sibStore.getData(`${base}${first['@id']}`);
    assert.equal(await alone['foaf:name'], first['foaf:name']);

    const organisation = await member['organisation'];
    const expectedOrganisation = reference.organisations['ldp:contains'].find(
      candidate => candidate['@id'] === first.organisation['@id'],
    );
    assert.equal(organisation['@id'], expectedOrganisation['@id']);
    assert.equal(
      await organisation['foaf:name'],
      expectedOrganisation['foaf:name'],
    );
  });

  it('loads the organisations', async () => {
    const container = await sibStore.getData(`${base}/organisations/`);
    const organisations = await container['listPredicate'];
    assert.equal(organisations.length, SIZES.organisations);
    const [first] = reference.organisations['ldp:contains'];
    assert.equal(
      await organisations[0]['foaf:name'],
      await (await sibStore.getData(`${base}${first['@id']}`))['foaf:name'],
    );
  });

  it('loads the catalogue of the offerings, and follows one to its provider', async () => {
    const catalogue = await sibStore.getData(`${base}/catalogue`);
    const offerings = await catalogue['listPredicate'];
    const expected = reference.catalogue['dcat:dataset'];
    assert.equal(offerings.length, expected.length);
    assert.deepEqual(
      offerings.map(offering => offering['@id']),
      expected.map(offering => offering['@id']),
    );

    const [first] = expected;
    const [offering] = offerings;
    assert.equal(await offering['dct:title'], first['dct:title']);
    const provider = await offering['dct:publisher'];
    const expectedProvider = reference.organisations['ldp:contains'].find(
      candidate => candidate['@id'] === first['dct:publisher']['@id'],
    );
    assert.equal(provider['@id'], expectedProvider['@id']);
    assert.equal(await provider['foaf:name'], expectedProvider['foaf:name']);
  });

  it('lists the catalogue of the dataspace connector, and follows an offering to its provider', async () => {
    const connector = connectorStore(base);
    const catalogue = await connector.getCatalog();
    const expected = reference.connector['dcat:dataset'];
    assert.equal(catalogue['@id'], reference.connector['@id']);
    assert.equal(catalogue['dcat:dataset'].length, expected.length);

    const [dataset] = catalogue['dcat:dataset'];
    const [first] = expected;
    assert.equal(dataset['@id'], first['@id']);
    assert.equal(dataset['dcterms:title'], first['dcterms:title']);
    // The store serves a dataset of the catalogue by its id
    assert.equal(
      (await connector.loadResource(dataset['@id']))['@id'],
      first['@id'],
    );

    // The connector answers plain JSON: its provider is read by the LDP store
    const provider = await sibStore.getData(
      new URL(first['dcterms:publisher']['@id'], base).href,
    );
    const expectedProvider = reference.organisations['ldp:contains'].find(
      candidate => candidate['@id'] === first['dcterms:publisher']['@id'],
    );
    assert.equal(await provider['foaf:name'], expectedProvider['foaf:name']);
  });

  it('serves the offerings of the dataspace through the connector alone', async () => {
    const catalogue = await sibStore.getData(`${base}/catalogue`);
    const inCatalogue = new Set(
      (await catalogue['listPredicate']).map(offering => offering['@id']),
    );
    const connector = connectorStore(base);
    const datasets = (await connector.getCatalog())['dcat:dataset'];
    assert.equal(inCatalogue.size + datasets.length, SIZES.offerings);
    for (const dataset of datasets) {
      assert.equal(inCatalogue.has(dataset['@id']), false);
    }
  });
});

describe('The options of the local server', () => {
  beforeEach(async () => {
    await sibStore.cache.clear();
  });

  it('makes one source fail, and serves the others', async () => {
    const server = await startServer({ ...SIZES, fail: 'members' });
    try {
      await assert.rejects(sibStore.loadResource(`${server.url}/members/`));
      const organisations = await sibStore.getData(
        `${server.url}/organisations/`,
      );
      assert.equal(
        (await organisations['listPredicate']).length,
        SIZES.organisations,
      );
    } finally {
      await server.close();
    }
  });

  it('makes the source of the connector fail', async () => {
    const server = await startServer({ ...SIZES, fail: 'connector' });
    try {
      const connector = connectorStore(server.url);
      assert.equal(await connector.getCatalog(), null);
      const members = await sibStore.getData(`${server.url}/members/`);
      assert.equal((await members['listPredicate']).length, SIZES.members);
    } finally {
      await server.close();
    }
  });

  it('makes one source slow', async () => {
    const delay = 400;
    const server = await startServer({ ...SIZES, slow: 'catalogue', delay });
    try {
      const started = performance.now();
      const catalogue = await sibStore.getData(`${server.url}/catalogue`);
      const waited = performance.now() - started;
      assert.ok(catalogue, 'the catalogue is served');
      assert.ok(waited >= delay, `waited ${waited} ms for ${delay} ms`);
    } finally {
      await server.close();
    }
  });

  it('refuses a source which it does not know', async () => {
    await assert.rejects(
      startServer({ ...SIZES, fail: 'everything' }),
      /--fail takes one of/,
    );
  });
});
