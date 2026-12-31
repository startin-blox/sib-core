describe('store non-RDF fetch guards', function () {
  beforeEach(() => {
    cy.visit('/examples/e2e/store.html');
  });

  it('ignores a response which is not RDF', () => {
    cy.intercept('GET', '**/non-rdf-response', {
      headers: { 'content-type': 'text/html' },
      body: '<html></html>',
    });

    cy.window().then(async (win: any) => {
      expect(await win.sibStore.fetchData('/non-rdf-response')).to.be.undefined;
    });
  });

  it('does not fetch a nested file which cannot be RDF', () => {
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
