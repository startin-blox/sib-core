import { registerContext } from '../../../src/libs/store/contexts/index.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';

const baseUrl = Cypress.config().baseUrl;

/**
 * A context which is not one of the copies is loaded from the network, once
 * for the whole session, and a context registered by an application is
 * answered without any request.
 */
describe('contexts of the store', () => {
  /** A context URL which no copy of the package answers. */
  const contextUrl = (name: string) =>
    `${baseUrl}/examples/data/contexts/${name}-context.jsonld`;
  const resourceId = (name: string) => `/examples/data/contexts/${name}.jsonld`;
  const context = (title: string) => ({ '@context': { title } });

  const serve = (name: string, served: object) => {
    cy.intercept('GET', contextUrl(name), {
      body: served,
      headers: { 'content-type': 'application/ld+json' },
    }).as('context');
    cy.intercept('GET', `**${resourceId(name)}`, {
      body: {
        '@context': contextUrl(name),
        '@id': resourceId(name),
        title: 'Ada Lovelace',
      },
      headers: { 'content-type': 'application/ld+json' },
    });
  };

  it('loads an unknown context from the network, once per session', () => {
    const name = 'once';
    serve(name, context('http://example.org/once'));

    cy.wrap(null).then(async () => {
      // Each store parses the context and processes the resource as JSON-LD
      for (const store of [new LdpStore({}), new LdpStore({})]) {
        const resource: any = await store.getData(resourceId(name), {});
        const data = await resource.getResourceData();
        expect(data['http://example.org/once']).to.equal('Ada Lovelace');
      }
    });

    cy.get('@context.all').should('have.length', 1);
  });

  it('answers a context registered by the application', () => {
    const name = 'registered';
    serve(name, context('http://example.org/unreachable'));

    cy.wrap(null).then(async () => {
      registerContext(contextUrl(name), () =>
        context('http://example.org/registered'),
      );
      const resource: any = await new LdpStore({}).getData(
        resourceId(name),
        {},
      );
      const data = await resource.getResourceData();
      expect(data['http://example.org/registered']).to.equal('Ada Lovelace');
    });

    cy.get('@context.all').should('have.length', 0);
  });

  it('answers a context registered after it was loaded', () => {
    const name = 'replaced';
    serve(name, context('http://example.org/unreachable'));

    cy.wrap(null).then(async () => {
      const first: any = await new LdpStore({}).getData(resourceId(name), {});
      const firstData = await first.getResourceData();
      expect(firstData['http://example.org/unreachable']).to.equal(
        'Ada Lovelace',
      );

      registerContext(contextUrl(name), context('http://example.org/second'));

      const second: any = await new LdpStore({}).getData(
        resourceId(name),
        {},
        '',
        undefined,
        true,
      );
      const secondData = await second.getResourceData();
      expect(secondData['http://example.org/second']).to.equal('Ada Lovelace');
    });

    cy.get('@context.all').should('have.length', 1);
  });
});
