/**
 * The two well-known contexts are answered by copies of the package: a
 * resource which refers to them is displayed even when the hosts of their URLs
 * cannot be reached.
 */
describe('well-known contexts without the network', () => {
  /** What the application asked to the hosts of the contexts. */
  let asked: string[];

  beforeEach(() => {
    asked = [];
    for (const hostname of ['cdn.startinblox.com', 'www.w3.org']) {
      cy.intercept({ hostname }, req => {
        asked.push(req.url);
        req.destroy();
      });
    }
    cy.visit('/examples/e2e/well-known-contexts.html');
  });

  it('displays an LDP resource', () => {
    cy.get('#ldp').should('contain.text', 'Test User');
  });

  it('displays a DCAT catalog', () => {
    cy.get('#dcat').should('contain.text', 'First dataset');
  });

  it('asks nothing to the hosts of the contexts', () => {
    cy.get('#ldp').should('contain.text', 'Test User');
    cy.get('#dcat').should('contain.text', 'First dataset');
    cy.then(() => {
      expect(asked).to.deep.equal([]);
    });
  });
});
