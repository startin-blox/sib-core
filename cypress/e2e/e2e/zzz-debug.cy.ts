// TEMPORARY debug copy of solid-form.cy.ts - not to be committed
describe('solid-form', { testIsolation: false }, function () {
  let win: Window;
  const t0 = Date.now();
  const stamp = () => `${Date.now() - t0}ms`;

  this.beforeAll('visit', () => {
    cy.visit('/examples/e2e/solid-form.html');
    cy.window().then(w => {
      win = w;
      const log: any[] = ((w as any).__log = []);
      const push = (e: any) => log.push({ t: stamp(), ...e });
      (w as any).__push = push;

      w.addEventListener('unhandledrejection', (ev: any) => {
        push({
          kind: 'unhandledrejection',
          msg: String(ev.reason?.message || ev.reason),
          stack: String(ev.reason?.stack || '').slice(0, 900),
        });
      });

      const obs = new w.MutationObserver(muts => {
        for (const m of muts) {
          const target: any = m.target;
          const inForm = target.closest?.('#form-autosave');
          if (m.type === 'attributes') {
            if (m.attributeName === 'disabled') {
              push({
                kind: 'DISABLED-ATTR',
                tag: target.tagName,
                inAutosave: !!inForm,
                outer: target.outerHTML?.slice(0, 200),
              });
            }
            if (inForm && target.tagName === 'SELECT') {
              push({
                kind: 'select-attr',
                attr: m.attributeName,
                outer: target.outerHTML?.slice(0, 160),
              });
            }
          } else if (m.type === 'childList') {
            for (const node of Array.from(m.addedNodes) as any[]) {
              if (node.nodeType !== 1) continue;
              if (
                node.tagName === 'SELECT' ||
                node.hasAttribute?.('data-index') ||
                node.tagName === 'SOLID-FORM-DROPDOWN' ||
                node.tagName === 'SOLID-MULTIPLE-FORM'
              ) {
                push({
                  kind: 'added',
                  tag: node.tagName,
                  index: node.getAttribute?.('data-index'),
                  inAutosave: node.closest?.('#form-autosave') ? true : false,
                  outer: node.outerHTML?.slice(0, 160),
                });
              }
            }
            for (const node of Array.from(m.removedNodes) as any[]) {
              if (node.nodeType !== 1) continue;
              if (
                node.tagName === 'SELECT' ||
                node.hasAttribute?.('data-index') ||
                node.tagName === 'SOLID-FORM-DROPDOWN' ||
                node.tagName === 'SOLID-MULTIPLE-FORM'
              ) {
                push({
                  kind: 'removed',
                  tag: node.tagName,
                  index: node.getAttribute?.('data-index'),
                  outer: node.outerHTML?.slice(0, 160),
                });
              }
            }
          }
        }
      });
      obs.observe(w.document.body, {
        subtree: true,
        childList: true,
        attributes: true,
      });

      // poll for disabled / focused state of selects inside #form-autosave
      setInterval(() => {
        for (const s of Array.from(
          w.document.querySelectorAll('#form-autosave select'),
        ) as any[]) {
          if (s.disabled) {
            push({
              kind: 'POLL-DISABLED',
              outer: s.outerHTML.slice(0, 160),
            });
          }
        }
        const ae: any = w.document.activeElement;
        (w as any).__active = ae ? `${ae.tagName}#${ae.id}.${ae.className}` : null;
      }, 20);
    });
  });

  it('creation form', () => {
    cy.get('#form-1 input[type=text]').should('have.length', 2);
  });

  it('form ignores empty set', () => {
    cy.get('#form-0').within(() => {
      cy.get('input[type=text]').should('have.length', 2);
    });
  });

  it('edition form', () => {
    cy.get('#form-edition-1 input[type=text][name=name]')
      .should('have.value', 'Coliving')
      .type(' in BZH');
    cy.get('#form-edition-1 input[type=text][name="contact.email"]')
      .should('have.value', 'test-user@example.com')
      .clear()
      .type('admin@example.com');

    cy.intercept('PUT', '**/event-1.jsonld', {
      headers: {
        contentType: 'application/ld+json',
      },
    });

    cy.get('#form-edition-2 input[type=text][name=name]').type(' in BZH');
    cy.get('#form-edition-2 select').select('Pierre DLC');
    cy.get('#form-edition-2 input[type="submit"]').click();
    cy.get('#form-edition-2 input[type=text][name=name]').should(
      'have.value',
      'Coliving',
    );
  });

  it('widget creation', () => {
    cy.get('#form-3 solid-form-dropdown').should('have.attr', 'name', 'skills');
  });

  it('solid-form + pattern, title attributes', () => {
    cy.get('solid-form#form-5')
      .find('input')
      .should('have.attr', 'pattern', '[a-z]{3}');
  });

  it('re-render when label on submit-button change', () => {
    cy.get('solid-form#form-6').then(el => {
      el.attr('submit-button', 'Register the user');
    });
  });

  it('show errors without resetting', () => {
    cy.intercept('POST', '**/events.jsonld', {
      statusCode: 400,
      body: {
        name: ['Ensure this field has no more than 10 characters.'],
        '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      },
      headers: {
        'content-type': 'application/ld+json',
      },
    });

    cy.get('solid-form#form-7').find('input[name=name]').type('Mon très long titre');
    cy.get('solid-form#form-7').find('input[type=submit]').click();
    cy.get('solid-form#form-7')
      .find('[data-id="error"]')
      .should('contain', 'A validation error occurred.');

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
    cy.get('solid-form#form-addable > form > solid-form-dropdown-addable').should(
      'have.attr',
      'name',
      'skills',
    );
  });

  it('autocomplete attribute', () => {
    cy.get('solid-form#form-12 > form > solid-form-label-text')
      .eq(0)
      .should('have.attr', 'autocomplete', 'off');
  });

  it('autosaves form', () => {
    const push = (win as any).__push;
    const delay = Number(Cypress.env('delay') || 0);
    let patchCount = 0;
    cy.intercept('PATCH', '**/user-1.jsonld', req => {
      patchCount += 1;
      const n = patchCount;
      const d = n === 2 ? delay : 0;
      push({ kind: 'patch-request', n, delay: d, url: req.url.slice(-60) });
      if (d) {
        req.reply({
          delay: d,
          body: req.body,
          headers: {
            'content-type': 'application/ld+json',
            location: (req.body as any)['@id'] || '',
          },
        });
      }
    });
    // log pointer / focus events on selects of the autosave form
    for (const type of ['mousedown', 'mouseup', 'click', 'focus', 'blur', 'change']) {
      win.document.addEventListener(
        type,
        (ev: any) => {
          const target = ev.target;
          if (target?.tagName === 'SELECT' && target.closest?.('#form-autosave')) {
            push({
              kind: `evt-${type}`,
              attached: win.document.contains(target),
              outer: target.outerHTML.slice(0, 100),
            });
          }
        },
        true,
      );
    }
    win.document.addEventListener('focusin', (ev: any) => {
      push({ kind: 'focusin', tag: ev.target?.tagName });
    }, true);
    win.document.addEventListener('focusout', (ev: any) => {
      push({ kind: 'focusout', tag: ev.target?.tagName });
    }, true);
    cy.spy(win.sibStore, 'patch');
    cy.get('solid-form#form-autosave')
      .find('input[type="submit"]')
      .should('not.exist');
    cy.get('solid-form#form-autosave input[name="username"]')
      .type('a')
      .then(() => {
        push({
          kind: 'after-type',
          count: (win.sibStore.patch as any).callCount,
        });
        expect(win.sibStore.patch).to.have.callCount(0);
      });
    cy.get('solid-form#form-autosave input[name="username"]')
      .blur()
      .then(() => {
        push({
          kind: 'after-blur',
          count: (win.sibStore.patch as any).callCount,
        });
        cy.wait(200).then(() => {
          expect(win.sibStore.patch).to.have.callCount(1);
        });
      });
    cy.get('solid-form#form-autosave [data-index="skills0"] button')
      .click()
      .then(() => {
        push({
          kind: 'after-remove-click',
          count: (win.sibStore.patch as any).callCount,
        });
        expect(win.sibStore.patch).to.have.callCount(2);
      });
    push({ kind: 'before-select', active: (win as any).__active });
    cy.get('solid-form#form-autosave [data-index="skills1"] select')
      .select('PHP')
      .then(
        () => {
          push({
            kind: 'after-select',
            count: (win.sibStore.patch as any).callCount,
            active: (win as any).__active,
          });
          cy.wait(200).then(() => {
            expect(win.sibStore.patch).to.have.callCount(3);
          });
        },
      );
    cy.wait(1500);
    cy.then(() => {
      cy.writeFile('cypress/.debug-log.json', {
        log: (win as any).__log,
        count: (win.sibStore.patch as any).callCount,
        dom: (
          win.document.querySelector('#form-autosave') as any
        ).outerHTML.slice(0, 5000),
      });
    });
  });
});
