describe('solid-form request body of a multiple field', () => {
  const userUrl = '/examples/data/multiple-body/user.jsonld';
  const listUrl = '/examples/data/multiple-body/user-skills.jsonld';
  const usersUrl = '/examples/data/list/users/users.jsonld';
  const skill = (n: number) => ({
    '@id': `/examples/data/list/skills/skill-${n}.jsonld`,
  });
  const skills = (count: number) => [1, 2, 3].slice(0, count).map(skill);
  const optionValue = (n: number) => `{"@id": "${skill(n)['@id']}"}`;
  const context = 'https://cdn.startinblox.com/owl/context.jsonld';
  const range = 'range-skills="/examples/data/list/skills/skills.jsonld"';
  const items = '#x solid-multiple-form [data-index^="skills"]';

  const serve = (url: string, body: object) =>
    cy.intercept('GET', `**${url}`, {
      headers: { 'content-type': 'application/ld+json' },
      body: { '@context': context, '@id': url, ...body },
    });

  const createForm = (attributes: string) => {
    cy.intercept(
      { method: /^(PUT|PATCH|POST)$/, url: '**/*.jsonld' },
      { body: {} },
    ).as('save');
    cy.document().then(document => {
      document.body.innerHTML = `<solid-form id="x" ${attributes}></solid-form>`;
    });
  };

  // Edition of a user whose skills are stored in a container
  const editForm = (stored: number, attributes: string) => {
    const container = {
      '@id': listUrl,
      '@type': 'ldp:Container',
      'ldp:contains': skills(stored),
    };
    serve(listUrl, container);
    serve(userUrl, { username: 'admin', skills: container });
    createForm(
      `data-src="${userUrl}" fields="username, skills" ${range} ${attributes}`,
    );
  };

  const savedSkills = (method: string) =>
    cy.wait('@save').then(({ request }) => {
      expect(request.method).to.equal(method);
      const body =
        typeof request.body === 'string'
          ? JSON.parse(request.body)
          : request.body;
      return cy.wrap(body.skills);
    });

  const addItems = (count: number) => {
    for (let i = 0; i < count; i++) {
      cy.get('#x solid-multiple-form > button').click();
      cy.get(`${items} select`)
        .should('have.length', i + 1)
        .eq(i)
        .find('option')
        .should('have.length.gt', 3);
      cy.get(`${items} select`)
        .eq(i)
        .select(optionValue(i + 1));
    }
  };

  beforeEach(() => cy.visit('/examples/e2e/solid-form.html'));

  for (const count of [0, 1, 2]) {
    for (const [method, partial] of [
      ['PATCH', 'partial'],
      ['PUT', ''],
    ]) {
      for (const autosave of ['autosave', '']) {
        it(`${method} ${autosave || 'on submit'} with ${count} item(s)`, () => {
          editForm(count + 1, `multiple-skills ${partial} ${autosave}`);
          cy.get(`${items} select`).should('have.length', count + 1);
          cy.get(`${items} button`).first().click(); // saves if autosave
          if (!autosave) cy.get('#x input[type=submit]').click();
          savedSkills(method).should('deep.equal', {
            '@id': listUrl,
            'ldp:contains': skills(count + 1).slice(1),
          });
        });
      }
    }

    it(`POST on submit with ${count} item(s)`, () => {
      createForm(
        `data-src="${usersUrl}" fields="skills" multiple-skills ${range}`,
      );
      cy.get('#x solid-multiple-form > button').should('exist');
      addItems(count);
      cy.get('#x input[type=submit]').click();
      savedSkills('POST').should('deep.equal', skills(count));
    });

    it(`POST of text items with ${count} item(s)`, () => {
      createForm(
        `data-src="${usersUrl}" fields="skills" multiple-skills multiple-skills-widget="solid-form-text"`,
      );
      for (let i = 0; i < count; i++) {
        cy.get('#x solid-multiple-form > button').click();
        cy.get(`${items} input`)
          .eq(i)
          .type(`${i + 5}`);
      }
      cy.get('#x input[type=submit]').click();
      savedSkills('POST').should('deep.equal', ['5', '6'].slice(0, count));
    });

    it(`PUT of a multiple select with ${count} item(s)`, () => {
      editForm(2, 'multiple-skills="solid-form-multipleselect"');
      cy.get('#x select option:selected').should('have.length', 2);
      cy.get('#x select').invoke(
        'val',
        [1, 2].slice(0, count).map(optionValue),
      );
      cy.get('#x input[type=submit]').click();
      savedSkills('PUT').should('deep.equal', {
        '@id': listUrl,
        'ldp:contains': skills(count),
      });
    });
  }

  it('ignores an item which is not chosen', () => {
    createForm(
      `data-src="${usersUrl}" fields="skills" multiple-skills ${range}`,
    );
    addItems(1);
    cy.get('#x solid-multiple-form > button').click();
    cy.get(`${items} select`).should('have.length', 2);
    cy.get('#x input[type=submit]').click();
    savedSkills('POST').should('deep.equal', skills(1));
  });

  // a list which is not a container, compacted to one value when it has one item
  for (const [label, stored, attributes] of [
    ['resource', skill(1), `multiple-skills ${range}`],
    ['text', 'PHP', 'multiple-skills multiple-skills-widget="solid-form-text"'],
  ] as const) {
    it(`keeps a list for a stored ${label} list of one item`, () => {
      serve(userUrl, { username: 'admin', skills: [stored] });
      createForm(
        `data-src="${userUrl}" fields="username, skills" ${attributes}`,
      );
      // wait for the stored resource
      cy.get('#x input[name="username"]').should('have.value', 'admin');
      cy.get('#x input[type=submit]').click();
      savedSkills('PUT').should('deep.equal', [stored]);
    });
  }
});
