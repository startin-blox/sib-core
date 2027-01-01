describe('solid-form with a plain list', () => {
  const userUrl = '/examples/data/plain-list/user.jsonld';
  const usersUrl = '/examples/data/list/users/users.jsonld';
  const rangeUrl = '/examples/data/list/skills/skills.jsonld';
  const context = 'https://cdn.startinblox.com/owl/context.jsonld';
  const skill = (n: number) => ({
    '@id': `/examples/data/list/skills/skill-${n}.jsonld`,
  });
  const text = (n: number) => `skill ${n}`;
  const optionValue = (n: number) => `{"@id": "${skill(n)['@id']}"}`;
  const enumeration = 'enum-skills="skill 1, skill 2, skill 3"';
  const range = `range-skills="${rangeUrl}"`;

  const serve = (body: object, options: object = {}) =>
    cy.intercept('GET', `**${userUrl}`, {
      headers: { 'content-type': 'application/ld+json' },
      body: { '@context': context, '@id': userUrl, ...body },
      ...options,
    });

  const createForm = (attributes: string, src = userUrl) => {
    cy.intercept(
      { method: /^(PUT|PATCH|POST)$/, url: '**/*.jsonld' },
      { body: {} },
    ).as('save');
    cy.document().then(document => {
      document.addEventListener('save', cy.stub().as('saved'));
      document.body.innerHTML = `<solid-form id="x" data-src="${src}" fields="username, skills" ${attributes}></solid-form>`;
    });
  };

  const parse = (body: any) =>
    typeof body === 'string' ? JSON.parse(body) : body;

  const savedSkills = (expected: unknown, method = 'PUT') =>
    cy.wait('@save').then(({ request }) => {
      expect(request.method).to.equal(method);
      expect(parse(request.body).skills).to.deep.equal(expected);
    });

  const submit = () => cy.get('#x input[type=submit]').click();

  const shownItems = (selector: string, expected: string[]) =>
    cy.get('#x').should($form => {
      const values = Array.from(
        $form[0].querySelectorAll<HTMLInputElement>(selector),
        element => element.value,
      );
      expect(values).to.deep.equal(expected);
    });

  const multiple = (control: string) => ({
    shown: `[data-index^="skills"] ${control}`,
    removeAll: (count: number) => {
      for (let i = count; i > 0; i--) {
        cy.get('#x [data-index^="skills"] button').first().click();
        cy.get('#x [data-index^="skills"]').should('have.length', i - 1);
      }
    },
  });
  const select = {
    shown: 'option:checked',
    removeAll: () => cy.get('#x select').invoke('val', []).trigger('change'),
  };
  const checkboxes = {
    shown: 'input:checked',
    removeAll: (count: number) => {
      for (let i = count; i > 0; i--) {
        cy.get('#x input:checked').first().uncheck();
        cy.get('#x input:checked').should('have.length', i - 1);
      }
    },
  };

  // `item` is the stored value, `value` the one of the control which shows it
  type Item = (n: number) => unknown;
  const widgets = {
    'multiple texts': {
      ...multiple('input'),
      attributes: 'multiple-skills multiple-skills-widget="solid-form-text"',
      item: text,
      value: text,
    },
    'multiple dropdowns': {
      ...multiple('select'),
      attributes: `multiple-skills ${range}`,
      item: skill,
      value: optionValue,
    },
    'multiple dropdowns of an enum': {
      ...multiple('select'),
      attributes: `multiple-skills ${enumeration}`,
      item: text,
      value: text,
    },
    'a multiple select': {
      ...select,
      attributes: `multiple-skills="solid-form-multipleselect" ${range}`,
      item: skill,
      value: optionValue,
    },
    'a multiple select of an enum': {
      ...select,
      attributes: `multiple-skills="solid-form-multipleselect" ${enumeration}`,
      item: text,
      value: text,
    },
    checkboxes: {
      ...checkboxes,
      attributes: `multiple-skills="solid-form-checkboxes" ${range}`,
      item: skill,
      value: optionValue,
    },
    'checkboxes of an enum': {
      ...checkboxes,
      attributes: `multiple-skills="solid-form-checkboxes" ${enumeration}`,
      item: text,
      value: text,
    },
  };

  beforeEach(() => cy.visit('/examples/e2e/solid-form.html'));

  for (const [label, widget] of Object.entries(widgets)) {
    describe(label, () => {
      for (const count of [0, 1, 2]) {
        const numbers = [1, 2].slice(0, count);
        const stored = numbers.map(widget.item as Item);
        const editForm = () => {
          serve({ username: 'admin', skills: stored });
          createForm(widget.attributes);
          cy.get('#x input[name="username"]').should('have.value', 'admin');
          shownItems(widget.shown, numbers.map(widget.value));
        };

        it(`shows and keeps ${count} stored item(s)`, () => {
          editForm();
          submit();
          savedSkills(stored);
        });

        it(`sends an empty list after removing ${count} item(s)`, () => {
          editForm();
          widget.removeAll(count);
          shownItems(widget.shown, []);
          submit();
          savedSkills([]);
        });
      }
    });
  }

  for (const count of [1, 2]) {
    it(`saves the removal of ${count} item(s) with autosave`, () => {
      const stored = [1, 2].slice(0, count).map(text);
      serve({ username: 'admin', skills: stored });
      createForm(`${widgets['multiple texts'].attributes} autosave`);
      shownItems('[data-index] input', stored);
      cy.get('#x [data-index^="skills"] button').first().click();
      savedSkills(stored.slice(1));
    });
  }

  it('keeps the type of stored numbers', () => {
    serve({ username: 'admin', skills: [5, 6] });
    createForm(widgets['multiple texts'].attributes);
    shownItems('[data-index] input', ['5', '6']);
    submit();
    savedSkills([5, 6]);
  });

  for (const count of [1, 2]) {
    it(`keeps ${count} item(s) which a widget does not display`, () => {
      const stored = [1, 2].slice(0, count).map(text);
      serve({ username: 'admin', skills: stored });
      createForm('multiple-skills="solid-form-multicheckbox"');
      cy.get('#x input[name="username"]').should('have.value', 'admin');
      cy.get('#x fieldset').should('exist');
      submit();
      savedSkills(stored);
    });
  }

  for (const [label, widget] of Object.entries(widgets)) {
    for (const count of [0, 1, 2]) {
      it(`sends nothing while ${count} item(s) of ${label} are loading`, () => {
        const stored = [1, 2].slice(0, count).map(widget.item as Item);
        let respond: () => void;
        const response = new Promise<void>(resolve => {
          respond = resolve;
        });
        cy.intercept('GET', `**${userUrl}`, async request => {
          await response;
          request.reply({
            headers: { 'content-type': 'application/ld+json' },
            body: {
              '@context': context,
              '@id': userUrl,
              username: 'admin',
              skills: stored,
            },
          });
        });
        createForm(widget.attributes);
        submit();
        cy.wait(500);
        cy.get('@save.all').should('have.length', 0);
        cy.get('@saved').should('not.have.been.called');
        cy.then(() => respond());

        // once loaded, the form sends the stored items
        cy.get('#x input[name="username"]').should('have.value', 'admin');
        shownItems(widget.shown, [1, 2].slice(0, count).map(widget.value));
        submit();
        savedSkills(stored);
        cy.get('@save.all').should('have.length', 1);
      });
    }
  }

  it('creates one resource when submitted while the container is loading', () => {
    let respond: () => void;
    const response = new Promise<void>(resolve => {
      respond = resolve;
    });
    const slowUrl = '/examples/data/plain-list/users.jsonld';
    cy.intercept('GET', `**${slowUrl}`, async request => {
      await response;
      request.reply({
        headers: { 'content-type': 'application/ld+json' },
        body: {
          '@context': context,
          '@id': slowUrl,
          '@type': 'ldp:Container',
          'ldp:contains': [],
        },
      });
    });
    createForm(widgets['multiple texts'].attributes, slowUrl);
    submit();
    submit();
    cy.wait(500);
    cy.get('@save.all').should('have.length', 0);
    cy.then(() => respond());
    savedSkills([], 'POST');
    cy.wait(500);
    cy.get('@save.all').should('have.length', 1);
  });

  it('still creates a resource once the container is loaded', () => {
    createForm(widgets['multiple texts'].attributes, usersUrl);
    cy.get('#x solid-multiple-form > button').should('exist');
    cy.wait(500);
    submit();
    savedSkills([], 'POST');
  });
});
