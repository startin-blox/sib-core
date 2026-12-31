describe('solid-form request body when the option of a stored item is not available', () => {
  const userUrl = '/examples/data/unavailable/user.jsonld';
  const listUrl = '/examples/data/unavailable/user-skills.jsonld';
  const rangeUrl = '/examples/data/unavailable/skills.jsonld';
  const skill = (n: number) => ({
    '@id': `/examples/data/list/skills/skill-${n}.jsonld`,
  });
  const optionValue = (n: number) => `{"@id": "${skill(n)['@id']}"}`;
  const context = 'https://cdn.startinblox.com/owl/context.jsonld';

  const serve = (url: string, body: object, options: object = {}) =>
    cy.intercept('GET', `**${url}`, {
      headers: { 'content-type': 'application/ld+json' },
      body: { '@context': context, '@id': url, ...body },
      ...options,
    });

  const container = (url: string, items: object[]) => ({
    '@id': url,
    '@type': 'ldp:Container',
    'ldp:contains': items,
  });

  const ranges = {
    slow: () =>
      serve(rangeUrl, container(rangeUrl, []), { delay: 60000 }).as('range'),
    failing: () => serve(rangeUrl, {}, { statusCode: 500 }).as('range'),
    'without the stored items': () =>
      serve(rangeUrl, container(rangeUrl, [skill(3)])).as('range'),
  };

  const editForm = (
    range: keyof typeof ranges,
    skills: object | string,
    attributes: string,
  ) => {
    ranges[range]();
    serve(userUrl, { username: 'admin', skills });
    cy.intercept(
      { method: /^(PUT|PATCH|POST)$/, url: '**/*.jsonld' },
      { body: {} },
    ).as('save');
    cy.document().then(document => {
      document.addEventListener('save', cy.stub().as('saved'));
      document.body.innerHTML = `<solid-form id="x" data-src="${userUrl}" fields="username, skills" range-skills="${rangeUrl}" ${attributes}></solid-form>`;
    });
    cy.get('#x input[name="username"]').should('have.value', 'admin');
    // a slow range is never received, a missing option is only known once it is
    if (range === 'failing') cy.wait('@range');
    if (range === 'without the stored items')
      cy.get(`#x [value='${optionValue(3)}']`).should('exist');
  };

  const storedList = () => {
    const stored = container(listUrl, [skill(1), skill(2)]);
    serve(listUrl, stored);
    return stored;
  };

  const savedSkills = () =>
    cy.wait('@save').then(({ request }) => {
      const body =
        typeof request.body === 'string'
          ? JSON.parse(request.body)
          : request.body;
      return cy.wrap(body.skills);
    });

  const list = (...items: number[]) => ({
    '@id': listUrl,
    'ldp:contains': items.map(skill),
  });

  const submit = () => cy.get('#x input[type=submit]').click();

  const widgets = {
    'multiple dropdowns': {
      attributes: 'multiple-skills',
      ready: () =>
        cy
          .get('#x solid-multiple-form [data-index^="skills"] select')
          .should('have.length', 2),
      removeFirst: () =>
        cy.get('#x [data-index^="skills"] button').first().click(),
    },
    'a multiple select': {
      attributes: 'multiple-skills="solid-form-multipleselect"',
      ready: () => cy.get('#x solid-form-dropdown select').should('exist'),
      removeFirst: () =>
        cy
          .get('#x select')
          .invoke('val', [optionValue(2)])
          .trigger('change'),
    },
    checkboxes: {
      attributes: 'multiple-skills="solid-form-checkboxes"',
      ready: () =>
        cy.get('#x solid-form-multicheckbox fieldset').should('exist'),
      removeFirst: () =>
        cy.get(`#x input[value='${optionValue(1)}']`).uncheck(),
    },
  };

  beforeEach(() => cy.visit('/examples/e2e/solid-form.html'));

  for (const range of Object.keys(ranges) as (keyof typeof ranges)[]) {
    describe(`range ${range}`, () => {
      for (const [label, widget] of Object.entries(widgets)) {
        for (const autosave of ['autosave', '']) {
          if (!autosave) {
            it(`keeps the items of ${label} on submit`, () => {
              editForm(range, storedList(), widget.attributes);
              widget.ready();
              submit();
              savedSkills().should('deep.equal', list(1, 2));
            });
          }

          // an item without option is not displayed: only the multiple
          // dropdowns let the user remove it
          if (label !== 'multiple dropdowns') continue;
          it(`only removes the removed item of ${label} ${autosave || 'on submit'}`, () => {
            editForm(range, storedList(), `${widget.attributes} ${autosave}`);
            widget.ready();
            widget.removeFirst();
            if (!autosave) submit();
            savedSkills().should('deep.equal', list(2));
          });
        }
      }

      it('keeps the value of a single dropdown on submit', () => {
        editForm(range, skill(1), '');
        cy.get('#x select').should('exist');
        submit();
        savedSkills().should('deep.equal', skill(1));
      });

      it('keeps the value of a single dropdown with autosave', () => {
        editForm(range, skill(1), 'autosave');
        cy.get('#x select').should('exist');
        cy.get('#x input[name="username"]').type('2').blur();
        savedSkills().should('deep.equal', skill(1));
      });
    });
  }

  for (const label of ['a multiple select', 'checkboxes'] as const) {
    for (const autosave of ['autosave', '']) {
      it(`only removes the removed item of ${label} ${autosave || 'on submit'}, without the other one in the range`, () => {
        serve(rangeUrl, container(rangeUrl, [skill(1), skill(3)]));
        serve(userUrl, { username: 'admin', skills: storedList() });
        cy.intercept('PUT', '**/*.jsonld', { body: {} }).as('save');
        cy.document().then(document => {
          document.addEventListener('save', cy.stub().as('saved'));
          document.body.innerHTML = `<solid-form id="x" data-src="${userUrl}" fields="username, skills" range-skills="${rangeUrl}" ${widgets[label].attributes} ${autosave}></solid-form>`;
        });
        const checked =
          label === 'checkboxes' ? 'input:checked' : 'option:selected';
        cy.get(`#x ${checked}`).should('have.length', 1);
        // the multiple select already saves when it gets its stored values:
        // let this save end before removing
        if (autosave && label === 'a multiple select') {
          savedSkills().should('deep.equal', list(1, 2));
          cy.get('@saved').should('have.been.called');
        }
        if (label === 'checkboxes') widgets.checkboxes.removeFirst();
        else cy.get('#x select').invoke('val', []).trigger('change');
        if (!autosave) submit();
        savedSkills().should('deep.equal', list(2));
      });
    }
  }

  // the first option of this widget is selected by the browser
  it('keeps the value of an autocompletion dropdown', () => {
    editForm(
      'without the stored items',
      skill(1),
      'widget-skills="solid-form-dropdown-autocompletion"',
    );
    cy.get('#x .ss-main').should('exist');
    submit();
    savedSkills().should('deep.equal', skill(1));
  });

  it('sends what the user chose in a single dropdown', () => {
    editForm('without the stored items', skill(1), '');
    cy.get('#x select').select(optionValue(3));
    submit();
    savedSkills().should('deep.equal', skill(3));
  });

  it('does not restore a value which the user replaced by nothing', () => {
    editForm('failing', 'Cobol', 'enum-skills="PHP, HTML"');
    cy.get('#x select').select('PHP');
    cy.get('#x select').select('');
    submit();
    savedSkills().should('equal', '');
  });

  it('does not add an item which is not filled in', () => {
    editForm('failing', storedList(), 'multiple-skills');
    widgets['multiple dropdowns'].ready();
    cy.get('#x solid-multiple-form > button').click();
    cy.get('#x [data-index^="skills"] select').should('have.length', 3);
    submit();
    savedSkills().should('deep.equal', list(1, 2));
  });
});
