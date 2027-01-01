describe('saving a text in several languages', () => {
  const datasetUrl = '/examples/data/translations/dataset.jsonld';
  const nestedUrl = '/examples/data/translations/nested.jsonld';
  const context = 'https://cdn.startinblox.com/owl/context.jsonld';
  const text = (language: string, value: string) => ({
    '@language': language,
    '@value': value,
  });
  // The store gives the language tags back in lower case
  const names = [text('en', 'Hello'), text('fr-fr', 'Salut')];

  const show = (html: string, name: unknown = names) => {
    for (const url of [datasetUrl, nestedUrl])
      cy.intercept('GET', `**${url}`, {
        headers: { 'content-type': 'application/ld+json' },
        body: {
          '@context': context,
          '@id': url,
          username: 'admin',
          name,
          ...(url === datasetUrl && { profile: { '@id': nestedUrl } }),
        },
      });
    cy.intercept(
      { method: /^(PUT|PATCH)$/, url: '**/*.jsonld' },
      { body: {} },
    ).as('save');
    cy.document().then(document => {
      document.body.innerHTML = html;
    });
  };

  const saved = (check: (body: any, method: string) => void) =>
    cy.wait('@save').then(({ request }) => {
      const { body, method } = request;
      check(typeof body === 'string' ? JSON.parse(body) : body, method);
    });

  const nameInput = () => cy.get('input[name$="name"]:not([name="username"])');
  const submit = () => cy.get('input[type=submit]').click();
  const form = (attributes = '', fields = 'username, name') =>
    `<solid-form data-src="${datasetUrl}" fields="${fields}" ${attributes}></solid-form>`;

  beforeEach(() =>
    cy.visit('/examples/e2e/solid-form.html', {
      onBeforeLoad: win => win.localStorage.setItem('language', 'fr'),
    }),
  );

  for (const [attributes, method] of [
    ['', 'PUT'],
    ['partial', 'PATCH'],
  ]) {
    it(`keeps every language of an unchanged text (${method})`, () => {
      show(form(attributes));
      nameInput().should('have.value', 'Salut');
      cy.get('input[name="username"]').clear().type('root');
      submit();
      saved((body, used) => {
        expect(used).to.equal(method);
        expect(body.username).to.equal('root');
        expect(body.name).to.deep.equal(names);
      });
    });

    it(`replaces only the shown language (${method})`, () => {
      show(form(attributes));
      nameInput().should('have.value', 'Salut').clear().type('Bonjour');
      submit();
      saved(body =>
        expect(body.name).to.deep.equal([
          text('en', 'Hello'),
          text('fr-fr', 'Bonjour'),
        ]),
      );
    });
  }

  it('removes only the shown language when the text is emptied', () => {
    show(form());
    nameInput().should('have.value', 'Salut').clear();
    submit();
    saved(body => expect(body.name).to.deep.equal([text('en', 'Hello')]));
  });

  it('replaces the English text when it is the one shown', () => {
    const others = [text('de', 'Hallo'), text('en', 'Hello')];
    show(form(), others);
    nameInput().should('have.value', 'Hello').clear().type('Hi');
    submit();
    saved(body =>
      expect(body.name).to.deep.equal([text('de', 'Hallo'), text('en', 'Hi')]),
    );
  });

  it('keeps several texts of the shown language, and texts like numbers', () => {
    const several = [
      text('fr', '2.0'),
      text('en', 'Two'),
      text('fr', 'Deuxième'),
    ];
    show(form(), several);
    nameInput().should('not.have.value', '');
    submit();
    saved(body =>
      expect(body.name).to.have.deep.members(several).and.have.length(3),
    );
  });

  it('still sends a plain text for a text without translations', () => {
    show(form(), 'Salut');
    nameInput().should('have.value', 'Salut').clear().type('Bonjour');
    submit();
    saved(body => expect(body.name).to.equal('Bonjour'));
  });

  it('keeps the translations of a nested resource', () => {
    show(form('', 'username, profile.name'));
    nameInput().should('have.value', 'Salut').clear().type('Bonjour');
    submit();
    saved(body =>
      expect(body.profile.name).to.deep.equal([
        text('en', 'Hello'),
        text('fr-fr', 'Bonjour'),
      ]),
    );
  });

  it('keeps them with inline editing', () => {
    show(
      `<solid-display data-src="${datasetUrl}" fields="name" widget-name="solid-display-div" editable-name></solid-display>`,
    );
    cy.get('[data-editable]').should('have.text', 'Salut');
    cy.get('solid-display button').click();
    cy.get('[data-editable]').then($field => {
      $field[0].innerText = 'Bonjour';
      $field[0].dispatchEvent(new Event('focusout'));
    });
    saved(body =>
      expect(body.name).to.deep.equal([
        text('en', 'Hello'),
        text('fr-fr', 'Bonjour'),
      ]),
    );
  });

  it('keeps them in an editable table', () => {
    show(
      `<solid-table data-src="${datasetUrl}" fields="name" editable-name></solid-table>`,
    );
    nameInput().should('have.value', 'Salut').clear().type('Bonjour').blur();
    saved(body =>
      expect(body.name).to.deep.equal([
        text('en', 'Hello'),
        text('fr-fr', 'Bonjour'),
      ]),
    );
  });
});
