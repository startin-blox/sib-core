// The stored value of a field must not be displayed as one more choice
describe('choices of the widgets of the example pages', () => {
  // the lists of the autocompletion repeat the options of their select
  const choices = 'select option, input[type="checkbox"], input[type="radio"]';

  const countChoices = (document: Document) =>
    document.querySelectorAll(choices).length;

  // counts measured before the stored values were kept
  for (const [page, count] of [
    ['solid-form-multipleselect-list', 87],
    ['multiple', 26],
    ['solid-form-auto-complete', 24],
    ['solid-form', 81],
    ['e2e/widgets-form-multiple', 106],
  ] as const) {
    it(`${page}.html has the same choices, none showing an address`, () => {
      // server.js cannot run the sources the examples import: use the build
      cy.intercept('GET', '**/src/index.ts', {
        headers: { 'content-type': 'application/javascript' },
        body: "import '/dist/index.js';",
      });
      cy.visit(`/examples/${page}.html`);
      cy.wait(8000); // let all the ranges and stored values load
      cy.document().then(document => {
        expect(countChoices(document)).to.equal(count);
        for (const choice of document.querySelectorAll(choices)) {
          const label =
            choice.closest('label')?.textContent ?? choice.textContent;
          expect(label).not.to.match(/\.jsonld|https?:\/\/|\/examples\//);
        }
      });
    });
  }
});
