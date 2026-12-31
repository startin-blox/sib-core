describe('static import of the built package', () => {
  it('exposes its exports as soon as the importing module runs', () => {
    cy.visit('/examples/e2e/static-import.html');
    cy.window()
      .should('have.property', 'imported')
      .then((imported: any) => {
        expect(imported.Sib).to.have.property('register');
        expect(imported.StoreService).to.exist;
      });
  });
});
