// A federation source list only references its sources. The same URL is also a
// real container. The cached result must not depend on which one arrives last.
const context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  ldp: 'http://www.w3.org/ns/ldp#',
  sib: 'https://cdn.startinblox.com/owl#',
  acl: 'http://www.w3.org/ns/auth/acl#',
  permissions: 'acl:accessControl',
};

const containerUrl = 'https://ldp-server.test/users/';
const sourcesUrl = 'https://ldp-server.test/sources/users/';

const container = {
  '@context': context,
  '@id': containerUrl,
  '@type': 'ldp:Container',
  'ldp:contains': [
    { '@id': `${containerUrl}matthieu/`, username: 'matthieu' },
    { '@id': `${containerUrl}jbpasquier/`, username: 'jbpasquier' },
  ],
  permissions: ['add', 'view'],
};

const sources = {
  '@context': context,
  '@id': sourcesUrl,
  '@type': 'ldp:Container',
  'ldp:contains': [
    {
      '@id': containerUrl,
      '@type': 'sib:federatedContainer',
      permissions: ['view'],
    },
  ],
};

describe('store: container referenced as a federation source', () => {
  const orders = {
    'container then source list': [containerUrl, sourcesUrl],
    'source list then container': [sourcesUrl, containerUrl],
  };

  for (const [name, urls] of Object.entries(orders)) {
    it(`keeps the container content (${name})`, () => {
      for (const [url, body] of [
        [containerUrl, container],
        [sourcesUrl, sources],
      ] as const) {
        cy.intercept('GET', url, {
          body,
          headers: { 'content-type': 'application/ld+json' },
        });
      }
      cy.visit('/examples/e2e/store.html');
      cy.window().then(async (win: any) => {
        for (const url of urls) await win.sibStore.getData(url, context);

        const resource = await win.sibStore.get(containerUrl);
        const children = await resource['ldp:contains'];
        expect(children).to.have.length(2);
        expect(await resource.permissions).to.have.length(2);
      });
    });
  }
});
