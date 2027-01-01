/**
 * `solid-display` and `solid-form-search` on an index: they must leave their
 * loading state, whatever the index answers.
 */

const DATA = 'http://0.0.0.0:3000/examples/data/ai/cypress';
const MISSING_INDEX = `${DATA}/3DObjects-missing-index.jsonld`;

/** The answer of the missing index takes a moment, so that the loading state
 * of the search which asks for it can be seen. */
const missingIndex = () =>
  cy
    .intercept('GET', MISSING_INDEX, {
      statusCode: 404,
      body: { detail: 'Not found.' },
      delay: 500,
    })
    .as('missingIndex');

describe(
  'index search of solid-display',
  { testIsolation: false },
  function () {
    this.beforeAll('visit', () => {
      cy.visit('/examples/e2e/index-search.html');
    });

    it('leaves the loading state when the index answers', () => {
      cy.intercept('GET', `${DATA}/titles/cas.jsonld`).as('casIndex');
      cy.get('#index-search [name="tc:title"] input').type('cas');
      cy.get('#index-search form').submit();
      // Two levels of indexes are read and validated first: slow on a busy machine.
      cy.wait('@casIndex', { timeout: 20000 });
      cy.get('#index-search-loader', { timeout: 20000 }).should(
        'have.attr',
        'hidden',
      );
    });

    it('leaves the loading state when the index is missing', () => {
      missingIndex();
      cy.get('#missing-index-search [name="tc:title"] input').type('cas');
      cy.get('#missing-index-search form').submit();
      cy.get('#missing-index-loader').should('not.have.attr', 'hidden');
      cy.wait('@missingIndex');
      cy.get('#missing-index-loader').should('have.attr', 'hidden');
    });

    it('keeps the search form usable after a missing index', () => {
      missingIndex();
      cy.get('#missing-index-search [name="tc:title"] input')
        .clear()
        .type('Cēsis');
      cy.get('#missing-index-search form').submit();
      cy.get('#missing-index-loader').should('not.have.attr', 'hidden');
      cy.wait('@missingIndex');
      cy.get('#missing-index-loader').should('have.attr', 'hidden');
      cy.get('#missing-index-search [name="tc:title"] input').should(
        'have.value',
        'Cēsis',
      );
    });
  },
);
