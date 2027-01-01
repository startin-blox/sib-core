import manifest from '../../../docs/components.json';

const elements = manifest.modules.flatMap(module => module.declarations);

describe('the catalogue of the components', () => {
  it('declares the attributes observed by the registered elements', () => {
    cy.visit('/examples/e2e/public-exports.html');
    cy.window().its('publicExports').should('exist');
    cy.window().then(win => {
      for (const { tagName, attributes } of elements) {
        const element: any = win.customElements.get(tagName);
        const declared = attributes
          .filter(attribute => 'fieldName' in attribute)
          .map(attribute => attribute.name);
        expect([...element.observedAttributes].sort(), tagName).to.deep.equal(
          declared.sort(),
        );
      }
    });
  });
});
