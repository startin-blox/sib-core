describe('solid-display offline', { testIsolation: false }, () => {
  const users = '**/examples/data/list/users/users.jsonld';
  const names = () => cy.get('body > solid-display solid-display');

  it('displays the cached data when the network is blocked', () => {
    cy.visit('/examples/solid-display-offline.html', {
      onBeforeLoad: win => {
        win.indexedDB.deleteDatabase('offline-example');
      },
    });
    cy.get('body > solid-display').should('contain.text', 'Paris Hilton');
    names()
      .its('length')
      .then(count => {
        cy.intercept('GET', '**/*.jsonld', { forceNetworkError: true }).as(
          'blocked',
        );
        cy.reload();
        cy.wait('@blocked');
        cy.get('body > solid-display').should('contain.text', 'Paris Hilton');
        names().should('have.length', count);
        cy.window()
          .its('sibStore')
          .should(store => {
            expect(store.isStale('/examples/data/list/users/users.jsonld')).to
              .be.true;
          });
      });
  });

  it('refreshes the displayed data, without duplicating it', () => {
    // A first load with the network, to start from the data of the server
    cy.intercept('GET', '**/*.jsonld', req => req.continue());
    cy.reload();
    cy.get('body > solid-display').should('contain.text', 'Paris Hilton');
    names()
      .its('length')
      .then(count => {
        cy.request('/examples/data/list/users/users.jsonld').then(response => {
          const body =
            typeof response.body === 'string'
              ? JSON.parse(response.body)
              : response.body;
          body['ldp:contains'][1].name = 'Paris Refreshed';
          cy.intercept('GET', users, {
            body,
            headers: { 'content-type': 'application/ld+json' },
          });
        });
        cy.reload();
        cy.get('body > solid-display').should(
          'contain.text',
          'Paris Refreshed',
        );
        names().should('have.length', count);
      });
  });

  it('removes the data the server does not give anymore', () => {
    cy.intercept('GET', users, { statusCode: 403, body: {} }).as('refused');
    cy.reload();
    cy.wait('@refused');
    cy.window().should(async win => {
      const store = (win as any).sibStore;
      expect(await store.get('/examples/data/list/users/users.jsonld')).to.be
        .null;
    });
    cy.get('body > solid-display').should(
      'not.contain.text',
      'Paris Refreshed',
    );
  });
});
