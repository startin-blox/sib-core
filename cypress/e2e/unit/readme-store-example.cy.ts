/**
 * Runs the store example of README.md, as it is written, against a fake
 * server: `dist/store.js` replaces `@startinblox/store` in its import. It
 * fails when the example does not read or send what it shows.
 */

const SERVER = 'https://example.org';
const LIST = `${SERVER}/users/`;
const ADA = `${SERVER}/users/1/`;
const GRACE = `${SERVER}/users/2/`;

const CONTEXT = {
  '@vocab': 'https://example.org/vocab#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  ldp: 'http://www.w3.org/ns/ldp#',
};

type Resource = Record<string, unknown>;

type RecordedRequest = {
  method: string;
  url: string;
  contentType: string;
  body: unknown;
};

/** The JavaScript example of README.md which imports the store package. */
function storeExample(readme: string): string {
  const blocks = [
    ...readme.matchAll(/```(?:js|javascript)\n([\s\S]*?)```/g),
  ].map(match => match[1]);
  const example = blocks.find(block =>
    /from\s+['"]@startinblox\/store['"]/.test(block),
  );
  if (!example)
    throw new Error(
      'README.md has no JavaScript example importing @startinblox/store',
    );
  return example;
}

describe('store example of README.md', () => {
  it('reads the list and its items, and sends the change', () => {
    const resources: Record<string, Resource> = {
      [LIST]: {
        '@id': LIST,
        '@type': 'ldp:Container',
        'ldp:contains': [{ '@id': ADA }, { '@id': GRACE }],
      },
      [ADA]: { '@id': ADA, '@type': 'foaf:Person', name: 'Ada' },
      [GRACE]: { '@id': GRACE, '@type': 'foaf:Person', name: 'Grace' },
    };
    const requests: RecordedRequest[] = [];
    let example = '';

    cy.visit('/examples/e2e/store.html');

    // The fake server of the ids of the example: it keeps the resources in
    // memory, and a PATCH updates the one it targets, as a real one does.
    cy.intercept({ url: new RegExp(`^${SERVER}/`) }, req => {
      const resource = resources[req.url];
      requests.push({
        method: req.method,
        url: req.url,
        contentType: String(req.headers['content-type'] ?? ''),
        body: req.body,
      });
      if (!resource) {
        req.reply({
          statusCode: 404,
          headers: { 'content-type': 'application/ld+json' },
        });
        return;
      }
      if (req.method === 'PATCH')
        Object.assign(
          resource,
          typeof req.body === 'string' ? JSON.parse(req.body) : req.body,
        );
      req.reply({
        statusCode: 200,
        headers: { 'content-type': 'application/ld+json' },
        body: { '@context': CONTEXT, ...resource },
      });
    });

    cy.readFile('README.md').then((readme: string) => {
      example = storeExample(readme);
    });

    cy.window().then(async (win: Cypress.AUTWindow) => {
      // The example prints what it reads: keep it instead of the console.
      const logged: unknown[][] = [];
      win.console.log = (...args: unknown[]) => {
        logged.push(args);
      };

      const source = example.replaceAll(
        '@startinblox/store',
        new win.URL('/dist/store.js', win.location.href).href,
      );
      const module = win.URL.createObjectURL(
        new win.Blob([source], { type: 'text/javascript' }),
      );
      // The whole example runs here: a broken one rejects.
      await win.eval(`import(${JSON.stringify(module)})`);

      // What the example reads: the id and the name of each item of the list.
      expect(logged, 'id and name read for the first item').to.deep.include([
        ADA,
        'Ada',
      ]);
      expect(logged, 'id and name read for the second item').to.deep.include([
        GRACE,
        'Grace',
      ]);
      const reads = requests
        .filter(request => request.method === 'GET')
        .map(request => request.url);
      expect(reads[0], 'the list is read first').to.equal(LIST);
      expect([...new Set(reads)], 'nothing else is read').to.deep.equal([
        LIST,
        ADA,
        GRACE,
      ]);

      // What the example sends: one PATCH, which carries the change only.
      const sends = requests.filter(request => request.method !== 'GET');
      expect(sends, 'the change is the only request sent').to.have.length(1);
      expect(sends[0].method).to.equal('PATCH');
      expect(sends[0].url).to.equal(ADA);
      expect(sends[0].contentType).to.equal('application/ld+json');
      expect(sends[0].body).to.deep.equal({ name: 'Ada Lovelace' });
      expect(
        resources[ADA],
        'the fake server kept the change',
      ).to.have.property('name', 'Ada Lovelace');
    });
  });
});
