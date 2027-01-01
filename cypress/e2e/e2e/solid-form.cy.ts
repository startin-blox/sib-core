// TODO: We should make tests run independently of one another
describe('solid-form', { testIsolation: false }, function () {
  let win: Window;
  this.beforeAll('visit', () => {
    cy.visit('/examples/e2e/solid-form.html');
    cy.window().then(w => {
      win = w;
    });
  });

  it('creation form', () => {
    cy.get('#form-1 input[type=text]').should('have.length', 2);
    cy.get('#form-1 input[type=text][name=name]').should('have.value', '');
    cy.get('#form-1 input[type=text][name="contact.email"]').should(
      'have.value',
      '',
    );
    cy.get('#form-1').then($el => {
      return (<any>$el[0]).component.getFormValue().then(res => {
        expect(res).to.deep.equal({ name: '', contact: { email: '' } });
      });
    });
  });

  it('form ignores empty set', () => {
    cy.get('#form-0').within(() => {
      cy.get('input[type=text]').should('have.length', 2);
      cy.get('input[name=with]').should('exist');
      cy.get('input[name=field]').should('exist');
    });
  });

  it('edition form', () => {
    cy.get('#form-edition-1 input[type=text]').should('have.length', 2);
    cy.get('#form-edition-1 input[type=text][name=name]')
      .should('have.value', 'Coliving')
      .type(' in BZH');
    cy.get('#form-edition-1 input[type=text][name="contact.email"]')
      .should('have.value', 'test-user@example.com')
      .clear()
      .type('admin@example.com');
    cy.get('#form-edition-1').then($el => {
      return (<any>$el[0]).component.getFormValue().then(res => {
        expect(res).to.deep.equal({
          '@id': '/examples/data/list/events/event-1.jsonld',
          contact: {
            email: 'admin@example.com',
            '@id': '/examples/data/list/users/user-1.jsonld',
          },
          name: 'Coliving in BZH',
        });
      });
    });

    cy.intercept('PUT', '**/event-1.jsonld', {
      headers: {
        contentType: 'application/ld+json',
      },
    });

    cy.get('#form-edition-2 input[type=text][name=name]').type(' in BZH');
    cy.get('#form-edition-2 select').select('Pierre DLC');
    cy.get('#form-edition-2').then($el => {
      return (<any>$el[0]).component.getFormValue().then(res => {
        expect(res).to.deep.equal({
          name: 'Coliving in BZH',
          contact: {
            '@id': '/examples/data/list/users/user-4.jsonld',
          },
          '@id': '/examples/data/list/events/event-1.jsonld',
        });
      });
    });
    cy.get('#form-edition-2 input[type="submit"]').click();
    // After submit, form is re-rendered properly
    cy.get('#form-edition-2 input[type=text][name=name]').should(
      'have.value',
      'Coliving',
    );
    cy.get('#form-edition-2 select').should(
      'have.value',
      '{"@id": "/examples/data/list/users/user-1.jsonld"}',
    );

    // Nested container
    cy.get('#form-edition-3').then($el => {
      return (<any>$el[0]).component.getFormValue().then(res => {
        expect(res).to.deep.equal({
          skills: {
            'ldp:contains': [
              { '@id': '/examples/data/list/skills/skill-2.jsonld' },
              { '@id': '/examples/data/list/skills/skill-3.jsonld' },
            ],
            '@id': '/examples/data/list/users/user-1-skills.jsonld',
          },
          '@id': '/examples/data/list/users/user-1.jsonld',
        });
      });
    });
  });

  it('widget creation', () => {
    cy.get('#form-3 solid-form-dropdown')
      .should('have.attr', 'range', '/examples/data/list/skills/skills.jsonld')
      .should(
        'have.attr',
        'data-src',
        '/examples/data/list/skills/skills.jsonld',
      )
      .should('have.attr', 'order-desc', 'name')
      .should('have.attr', 'name', 'skills');

    cy.get('#form-3 solid-form-label-placeholder-text')
      .should('have.attr', 'label', 'Test label')
      .should('have.attr', 'placeholder', 'test placeholder')
      .should(
        'have.attr',
        'class',
        'solid-form-label-placeholder-text test-class',
      )
      .should('have.attr', 'required');

    cy.get('#form-3 solid-form-label-placeholder-text')
      .find('input')
      .should('have.attr', 'placeholder', 'test placeholder');
  });

  it('solid-form + pattern, title attributes', () => {
    cy.get('solid-form#form-5')
      .find('input')
      .should('have.attr', 'pattern', '[a-z]{3}')
      .and('have.attr', 'title', '3 lowercase letters');
  });

  it('re-render when label on submit-button change', () => {
    cy.get('solid-form#form-6')
      .find('input[type=submit]')
      .should('have.value', 'Register');
    cy.get('solid-form-search#form-search-6')
      .find('input[type=submit]')
      .should('have.value', 'Register');

    cy.get('solid-form#form-6').then(el => {
      el.attr('submit-button', 'Register the user');
      cy.get('solid-form#form-6')
        .find('input[type=submit]')
        .should('have.value', 'Register the user');
    });
    cy.get('solid-form-search#form-search-6').then(el => {
      el.attr('submit-button', 'Register the user');
      cy.get('solid-form-search#form-search-6')
        .find('input[type=submit]')
        .should('have.value', 'Register the user');
    });
  });

  it('show errors without resetting', () => {
    cy.intercept('POST', '**/events.jsonld', {
      statusCode: 400,
      body: {
        name: ['Ensure this field has no more than 10 characters.'],
        batches: {
          title: ['Title too long', 'Title not unique'],
          tasks: {
            '@id': ['Task with this urlid already exists.'],
            amount: ['Should be > 0'],
          },
        },
        '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      },
      headers: {
        'content-type': 'application/ld+json',
      },
    });

    cy.get('solid-form#form-7')
      .find('input[name=name]')
      .type('Mon très long titre');
    cy.get('solid-form#form-7').find('input[type=submit]').click();
    cy.get('solid-form#form-7')
      .find('[data-id="error"]')
      .should('contain', 'A validation error occurred.')
      .and('not.contain', '@context');
    cy.get('solid-form#form-7')
      .find('input[name=name]')
      .should('have.value', 'Mon très long titre');
    cy.get('solid-form#form-7')
      .find('.error[name=name] .error-message')
      .should('contain', 'Ensure this field has no more than 10 characters.');
    cy.get('solid-form#form-7')
      .find('.error[name="batches.title"] .error-message')
      .should('contain', 'Title too long');
    cy.get('solid-form#form-7')
      .find('.error[name="batches.tasks"] .error-message')
      .should('contain', 'Task with this urlid already exists.');
    cy.get('solid-form#form-7')
      .find('.error[name="batches.tasks"] .error-message')
      .should('contain', 'Should be > 0');

    // removes error after new submission
    cy.intercept('POST', '**/events.jsonld', {
      headers: {
        contentType: 'application/ld+json',
      },
      body: 'ok',
    });

    cy.get('solid-form#form-7').find('input[type=submit]').click();
    cy.get('solid-form#form-7').find('[data-id="error"]').should('be.empty');
  });

  it('partial attribute', () => {
    cy.spy(win.sibStore, 'put');
    cy.get('#form-8')
      .find('input[type=submit]')
      .click()
      .then(() => {
        expect(win.sibStore.put).to.be.called;
      });
    cy.spy(win.sibStore, 'patch');
    cy.get('#form-9')
      .find('input[type=submit]')
      .click()
      .then(() => {
        expect(win.sibStore.patch).to.be.called;
      });
  });

  it('naked attribute', () => {
    cy.get('#form-10').find('input[type=submit]').should('not.exist');
  });

  it('loader-id attribute', () => {
    cy.get('#form-loader').should('have.attr', 'hidden');
    cy.intercept('POST', '**/users.jsonld', {
      delay: 3000,
    });

    cy.get('#form-11').find('input[name=name]').type('Tryphon');
    cy.get('#form-11').find('input[type=submit]').click();
    cy.get('#form-loader').should('not.have.attr', 'hidden');
  });

  it('solid-form with addable attributes', () => {
    // Verify addable's attributes are passed in the solid-form-dropdown-addable
    cy.get('solid-form#form-addable > form > solid-form-dropdown-addable')
      .should('have.attr', 'name', 'skills')
      .and(
        'have.attr',
        'addable-data-src',
        '/examples/data/list/users/users.jsonld',
      )
      .and('have.attr', 'addable-fields', 'name')
      .and(
        'have.attr',
        'addable-widget-name',
        'solid-form-text-placeholder-label',
      )
      .and('have.attr', 'addable-placeholder-name', 'Enter skill name')
      .and('have.attr', 'addable-submit-button', 'Send name');
  });

  it('autocomplete attribute', () => {
    cy.get('solid-form#form-12 > form > solid-form-label-text')
      .eq(0)
      .should('have.attr', 'autocomplete', 'off');
    cy.get('solid-form#form-12 > form > solid-form-label-text')
      .eq(0)
      .find('input[type=text]')
      .should('have.attr', 'autocomplete', 'off');
    cy.get('solid-form#form-12 > form > solid-form-label-text')
      .eq(1)
      .should('not.have.attr', 'autocomplete');
  });

  it('autosaves form', () => {
    cy.spy(win.sibStore, 'patch').as('patch');
    cy.get('solid-form#form-autosave')
      .find('input[type="submit"]')
      .should('not.exist');
    cy.get('solid-form#form-autosave input[name="username"]')
      .type('a')
      .then(() => {
        expect(win.sibStore.patch).to.have.callCount(0);
      });
    cy.get('solid-form#form-autosave input[name="username"]').blur();
    cy.get('@patch').should('have.callCount', 1);
    cy.get('solid-form#form-autosave [data-index="skills0"] button').click();
    cy.get('@patch').should('have.callCount', 2);
    cy.get('solid-form#form-autosave [data-index="skills1"] select').select(
      'PHP',
    );
    cy.get('@patch').should('have.callCount', 3);

    // Without autosave, no requests
    cy.get('solid-form#form-autosave').then($el => {
      $el.removeAttr('autosave');
      cy.get('solid-form#form-autosave input[name="username"]')
        .type('a')
        .blur()
        .then(() => {
          expect(win.sibStore.patch).to.have.callCount(3);
        });
    });
  });

  it('submit-widget attribute', () => {
    cy.get('solid-form#form-submit-widget')
      .find('input[type="submit"]')
      .should('not.exist');
    cy.get('solid-form#form-submit-widget')
      .find('div')
      .children('button[type="submit"]')
      .should('exist')
      .and('have.text', 'OK');
  });

  it('solid-form-time widget with attributes', () => {
    cy.spy(win.sibStore, 'post');
    cy.get('solid-form#time-widget').find('input[name="name"]').type('webinar');
    // Check min attribute consideration
    cy.get('solid-form#time-widget').find('input[type="time"]').type('11:00');
    cy.get('solid-form#time-widget')
      .find('input[type="submit"]')
      .click()
      .then(() => {
        expect(win.sibStore.post).not.be.called;
      });
    // Check max attribute consideration
    cy.get('solid-form#time-widget').find('input[type="time"]').type('16:00');
    cy.get('solid-form#time-widget')
      .find('input[type="submit"]')
      .click()
      .then(() => {
        expect(win.sibStore.post).not.be.called;
      });
    // Check step attribute consideration
    cy.get('solid-form#time-widget').find('input[type="time"]').type('13:10');
    cy.get('solid-form#time-widget')
      .find('input[type="submit"]')
      .click()
      .then(() => {
        expect(win.sibStore.post).not.be.called;
      });
    cy.get('solid-form#time-widget').find('input[type="time"]').type('13:00');
    cy.get('solid-form#time-widget')
      .find('input[type="submit"]')
      .click()
      .then(() => {
        expect(win.sibStore.post).to.be.called;
      });
  });

  it('minlength attribute', () => {
    cy.spy(win.sibStore, 'post');
    cy.get('solid-form#minlength')
      .find('input[type="text"]')
      .type('{selectall}Sacha');
    cy.get('solid-form#minlength')
      .find('input[type="submit"]')
      .click()
      .then(() => {
        expect(win.sibStore.post).not.be.called;
      });
  });

  it('class-submit-button attribute', () => {
    cy.get('solid-form#class-submit-button > form')
      .find('div')
      .should('have.attr', 'class', 'submitB-class')
      .find('input[type="submit"]')
      .should('exist');
    cy.get('solid-form#class-submit-button2 > form')
      .find('div')
      .should('have.attr', 'class', 'submitB-class2')
      .find('button')
      .should('exist');
  });
});

describe('solid-form autosave during an update', () => {
  const form = 'solid-form#form-autosave';
  const selects = `${form} solid-multiple-form select`;
  const skillsUrl = '/examples/data/list/users/user-1-skills.jsonld';
  const skill = (n: number) =>
    `{"@id": "/examples/data/list/skills/skill-${n}.jsonld"}`;

  const shouldHaveSkills = (...ids: number[]) =>
    cy.get(selects).should($selects => {
      expect([...$selects].map((s: any) => s.value)).to.deep.equal(
        ids.map(skill),
      );
    });

  // Changes the list on the server side. The files served to the tests never
  // change: without this, a save is followed by the list it had before.
  const serverHolds = (...ids: number[]) => {
    cy.intercept('GET', `**${skillsUrl}`, {
      headers: { 'content-type': 'application/ld+json' },
      body: {
        '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
        '@id': skillsUrl,
        '@type': 'ldp:Container',
        'ldp:contains': ids.map(n => ({
          '@id': `/examples/data/list/skills/skill-${n}.jsonld`,
        })),
      },
    });
  };

  // Changes the list on the server side, then makes the store fetch it again
  const serverSends = (...ids: number[]) => {
    serverHolds(...ids);
    cy.window().then((w: any) => w.sibStore.patch({}, skillsUrl));
  };

  beforeEach(() => {
    cy.visit('/examples/e2e/solid-form.html');
    shouldHaveSkills(2, 3);
  });

  it('keeps the choice and the focus made while a save is pending', () => {
    // Holds each save until the test releases it
    const pending: Array<() => void> = [];
    cy.window().then((w: any) => {
      const patch = w.sibStore.patch.bind(w.sibStore);
      cy.stub(w.sibStore, 'patch').callsFake(
        (...args) =>
          new Promise(resolve => pending.push(() => resolve(patch(...args)))),
      );
    });

    cy.get(`${form} input[name="username"]`).type('a').blur();
    cy.wrap(pending).should('have.length', 1);
    cy.get(selects).eq(1).select('PHP').focus();
    cy.get(selects)
      .eq(1)
      .then($select => {
        cy.wrap($select[0]).as('chosen');
      });
    cy.wrap(pending).should('have.length', 2);
    const updated = cy.stub();
    cy.get(`${form} solid-multiple-form`).then($multiple => {
      $multiple[0].addEventListener('populate', updated);
      pending[0](); // the second save stays pending
    });
    cy.wrap(updated).should('have.been.called');

    cy.get('@chosen').should($chosen => {
      expect($chosen[0].isConnected).to.be.true;
      expect($chosen[0]).to.have.value(skill(5));
      expect($chosen[0]).to.equal($chosen[0].ownerDocument.activeElement);
    });
    shouldHaveSkills(2, 5);
    // The text typed before the save is not reverted either
    cy.get(`${form} input[name="username"]`).should('have.value', 'admina');
    cy.then(() => pending[1]());
  });

  it('applies server changes and keeps the widgets still in the list', () => {
    cy.get(selects).eq(1).as('javascript');
    cy.get('@javascript').then($select => {
      const select = $select[0];
      serverSends(4, 3, 6);
      shouldHaveSkills(4, 3, 6);
      cy.get(selects)
        .eq(1)
        .should($kept => expect($kept[0]).to.equal(select));
      serverSends(3);
      shouldHaveSkills(3);
      cy.get(selects).should($kept => expect($kept[0]).to.equal(select));
      serverSends();
      cy.get(selects).should('not.exist');
    });
  });

  it('removes the clicked item and can add one again', () => {
    serverHolds(3);
    cy.intercept('PATCH', '**/user-1.jsonld').as('save');
    cy.get(selects)
      .eq(1)
      .then($javascript => {
        cy.get(`${form} [data-index="skills0"] button`).click();
        shouldHaveSkills(3);
        cy.get(selects).should($kept =>
          expect($kept[0]).to.equal($javascript[0]),
        );
      });
    cy.wait('@save').then(({ request }) => {
      const sent = JSON.stringify(request.body);
      expect(sent)
        .to.contain('skill-3.jsonld')
        .and.not.contain('skill-2.jsonld');
    });
    cy.get(`${form} solid-multiple-form > button`).click();
    cy.get(selects).should('have.length', 2).eq(1).should('have.value', '');
    // a server change keeps the new empty item
    serverSends(3, 4);
    cy.get(selects).should('have.length', 3);
    cy.get(selects).eq(1).should('have.value', '');
  });

  it('keeps an added item once the server has it', () => {
    cy.get(`${form} solid-multiple-form > button`).click();
    cy.get(selects)
      .should('have.length', 3)
      .eq(2)
      .find('option')
      .contains('Git');
    cy.intercept('PATCH', '**/user-1.jsonld', { delay: 500, body: {} }).as(
      'save',
    );
    cy.get(selects)
      .eq(2)
      .then($select => {
        const select = $select[0];
        cy.wrap(select).select('Git');
        serverSends(2, 3, 6);
        cy.wait('@save');
        shouldHaveSkills(2, 3, 6);
        cy.get(selects)
          .eq(2)
          .should($kept => expect($kept[0]).to.equal(select));
      });
  });
});
