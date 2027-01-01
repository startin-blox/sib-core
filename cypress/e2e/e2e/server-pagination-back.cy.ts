describe('server-pagination, back to a page already loaded', () => {
  it('shows the items of that page', () => {
    cy.visit('/examples/e2e/server-pagination.html');
    const user = (n: number) => `/examples/data/list/--user-${n}.jsonld`;

    cy.get('#list-1').contains(user(0));
    cy.get('#list-1 > nav button[data-id="next"]').click();
    cy.get('#list-1').contains(user(2));
    cy.get('#list-1 > nav button[data-id="prev"]').click();
    cy.get('#list-1').contains(user(0));
    cy.get('#list-1').contains(user(2)).should('not.exist');
  });
});
