describe('solid-display with IndexedDB', { testIsolation: false }, () => {
  const expectData = () => {
    // users.jsonld and group-3.jsonld give different names to the same users:
    // only assert the values which do not depend on the response cached last
    cy.get('body > solid-display')
      .eq(0)
      .should('contain.text', 'admin')
      .and('contain.text', 'paris');
    cy.get('body > solid-display').eq(1).should('contain.text', 'Coliving');
    cy.get('body > solid-display')
      .eq(2)
      .invoke('text')
      .should('match', /Blaise Pascal|Test User/);
    cy.window()
      .its('sibStore.cache.constructor.name')
      .should('equal', 'IndexedDBCacheManager');
  };

  it('displays fetched data, then the cached one after a reload', () => {
    cy.intercept('GET', '**/examples/data/list/users/users.jsonld').as('users');
    cy.visit('/examples/solid-display-indexeddb.html', {
      onBeforeLoad: win => {
        win.indexedDB.deleteDatabase('CacheManagerDB');
      },
    });
    expectData();
    cy.get('@users.all').should('have.length', 1);

    cy.reload();
    expectData();
    cy.get('@users.all').should('have.length', 1);
  });
});
