import { CustomGetter } from '../../../src/libs/store/impl/ldp/custom-getter.ts';

describe('store non-RDF fetch guards', () => {
  beforeEach(() => {
    cy.visit('/examples/e2e/store.html');
  });

  describe('CustomGetter._isResolvableAsRdf', () => {
    const getter = new CustomGetter('https://example.com/resource', {}, {}, {});

    it('refuses image, script and archive URLs whatever their case or query string', () => {
      const refused = [
        'https://example.com/photo.png',
        'https://example.com/photo.JPG?size=large',
        '/assets/icon.SVG?v=2',
        'https://example.com/app.js',
        'https://example.com/app.JS?cache=false',
        '/static/theme.CSS?v=1',
        'https://example.com/archive.zip',
        'https://example.com/archive.ZIP?download=1',
        'https://example.com/backup.tar.gz?token=abc',
        'https://example.com/photo.png?format=jsonld',
        'https://example.com/document.pdf#page=2',
      ];
      for (const url of refused) {
        expect(getter._isResolvableAsRdf(url), url).to.equal(false);
      }
    });

    it('accepts URLs without an extension, .jsonld URLs and relative paths', () => {
      const accepted = [
        'https://example.com/resource',
        'https://example.com/resource?image=photo.png',
        'https://example.com/data.jsonld',
        'https://example.com/data.JSONLD?version=2',
        '/examples/data/users.jsonld',
        '/resource-without-extension',
        'relative/path/to/data.jsonld',
        'relative/path/without/extension',
      ];
      for (const url of accepted) {
        expect(getter._isResolvableAsRdf(url), url).to.equal(true);
      }
    });

    it('refuses blank nodes and empty values', () => {
      const refused = ['', '_:b0', '_:b123'];
      for (const url of refused) {
        expect(getter._isResolvableAsRdf(url), url).to.equal(false);
      }
    });
  });

  describe('LdpStore.fetchData', () => {
    it('accepts application/ld+json with charset', () => {
      cy.intercept('GET', '**/rdf-with-charset', {
        statusCode: 200,
        headers: { 'content-type': 'application/ld+json; charset=utf-8' },
        body: { '@id': '/rdf-with-charset', name: 'RDF' },
      });

      cy.window().then(async (win: any) => {
        const data = await win.sibStore.fetchData('/rdf-with-charset');
        expect(data).to.deep.equal({
          '@id': '/rdf-with-charset',
          name: 'RDF',
        });
      });
    });

    it('returns nothing for text/html', () => {
      cy.intercept('GET', '**/non-rdf-response', {
        statusCode: 200,
        headers: { 'content-type': 'text/html' },
        body: '{"name":"not rdf"}',
      });

      cy.window().then(async (win: any) => {
        expect(await win.sibStore.fetchData('/non-rdf-response')).to.be
          .undefined;
      });
    });

    it('returns nothing for a missing content type', () => {
      cy.intercept('GET', '**/missing-content-type', {
        statusCode: 200,
        headers: {},
        body: '{"name":"not rdf"}',
      });

      cy.window().then(async (win: any) => {
        expect(await win.sibStore.fetchData('/missing-content-type')).to.be
          .undefined;
      });
    });

    it('returns nothing for a response that is not ok', () => {
      cy.intercept('GET', '**/failed-response', {
        statusCode: 500,
        headers: { 'content-type': 'application/ld+json' },
        body: '{"name":"error"}',
      });

      cy.window().then(async (win: any) => {
        expect(await win.sibStore.fetchData('/failed-response')).to.be
          .undefined;
      });
    });
  });

  it('reading a property that points to an image returns the URL and sends no request', () => {
    cy.window().then(async (win: any) => {
      const store = win.sibStore;
      await store.setLocalData(
        {
          '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
          '@id': 'store://local.non-rdf',
          // bare reference and described reference go through different guards
          picture: { '@id': '/avatar.png' },
          document: { '@id': '/file.pdf', name: 'File' },
        },
        'store://local.non-rdf',
      );
      const resource = await store.get('store://local.non-rdf');
      cy.spy(store, 'fetchData');

      expect(await resource.picture).to.equal('/avatar.png');
      expect(await resource.document).to.equal('/file.pdf');
      expect(store.fetchData).not.to.be.called;
    });
  });
});
