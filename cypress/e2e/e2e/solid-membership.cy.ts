const group = '/examples/data/membership/group.jsonld';
const otherGroup = '/examples/data/membership/other-group.jsonld';
const alice = 'https://example.org/users/alice/';
const bob = 'https://example.org/users/bob/';
const carol = 'https://example.org/users/carol/';

const interceptGroup = (url: string, members?: string[], delay = 0) => {
  cy.intercept('GET', url, {
    delay,
    headers: { 'content-type': 'application/ld+json' },
    body: {
      '@context': 'https://cdn.startinblox.com/owl/context.jsonld',
      '@id': url,
      '@type': 'foaf:Group',
      ...(members && { user_set: members.map(id => ({ '@id': id })) }),
    },
  });
};

const addMembership = (attributes: Record<string, string> = {}) => {
  cy.window().then((win: any) => {
    const element = win.document.createElement('solid-membership');
    for (const [name, value] of Object.entries({
      'data-src': group,
      ...attributes,
    }))
      element.setAttribute(name, value);
    win.document.body.appendChild(element);
  });
};

const addAuthElement = () => {
  cy.window().then((win: any) => {
    win.document.body.appendChild(win.document.createElement('sib-auth'));
  });
};

// Fake `sib-auth` element, logged in as `win.webId` (nobody when undefined)
const defineAuthElement = (webId?: string) => {
  cy.window().then((win: any) => {
    win.webId = webId;
    win.customElements.define(
      'sib-auth',
      class extends win.HTMLElement {
        get session() {
          return Promise.resolve(win.webId ? { webId: win.webId } : null);
        }
        getFetch() {
          return win.fetch.bind(win);
        }
      },
    );
  });
};

// The button is hidden by solid-ac-checker: the group grants no permission
const click = () => cy.get('solid-membership button').click({ force: true });

const patchedMembers = () =>
  cy.wait('@patch').then(({ request }) => {
    const body =
      typeof request.body === 'string'
        ? JSON.parse(request.body)
        : request.body;
    return body.user_set.map((user: any) => user['@id']);
  });

const expectNoPatch = () => {
  cy.wait(500);
  cy.get('@patch.all').should('have.length', 0);
};

describe('solid-membership', () => {
  beforeEach(() => {
    interceptGroup(group, [alice, bob]);
    cy.intercept('PATCH', '/examples/data/membership/*', {
      headers: { location: group },
      body: {},
    }).as('patch');
    cy.visit('/examples/e2e/solid-membership.html');
    cy.window().its('sibStore').should('exist');
  });

  it('removes a member from the group', () => {
    addAuthElement();
    defineAuthElement(alice);
    addMembership();
    cy.get('solid-membership .leave');
    click();
    patchedMembers().should('deep.equal', [bob]);
  });

  it('adds a non-member to the group', () => {
    addAuthElement();
    defineAuthElement(carol);
    addMembership();
    cy.get('solid-membership .join');
    click();
    patchedMembers().should('deep.equal', [alice, bob, carol]);
  });

  it('adds the user to a group without user_set', () => {
    interceptGroup(otherGroup);
    addAuthElement();
    defineAuthElement(carol);
    addMembership({ 'data-src': otherGroup });
    cy.get('solid-membership .join');
    click();
    patchedMembers().should('deep.equal', [carol]);
  });

  it('works with an auth element defined after the store', () => {
    addAuthElement();
    addMembership();
    defineAuthElement(alice);
    cy.window().then(async (win: any) => {
      expect(await win.sibStore.session).to.deep.equal({ webId: alice });
      expect(await win.sibStore.getSession()).to.deep.equal({ webId: alice });
    });
    cy.get('solid-membership .leave');
  });

  it('loads the group when the user logs in later', () => {
    addAuthElement();
    defineAuthElement();
    addMembership();
    cy.get('solid-membership .join');
    cy.window().then((win: any) => {
      win.webId = alice;
      win.document.dispatchEvent(
        new win.CustomEvent('sib-auth:activated', {
          detail: { fetch: win.fetch.bind(win) },
        }),
      );
    });
    cy.get('solid-membership .leave');
    click();
    patchedMembers().should('deep.equal', [bob]);
  });

  it('sends nothing when nobody is logged in', () => {
    addAuthElement();
    defineAuthElement();
    addMembership();
    click();
    expectNoPatch();
  });

  it('sends nothing for a target user when nobody is logged in', () => {
    addAuthElement();
    defineAuthElement();
    addMembership({ 'data-target-src': carol });
    click();
    expectNoPatch();
  });

  it('sends nothing without auth element', () => {
    addMembership();
    click();
    expectNoPatch();
  });

  it('sends nothing after a logout', () => {
    addAuthElement();
    defineAuthElement(alice);
    addMembership();
    cy.get('solid-membership .leave');
    cy.window().then((win: any) => {
      win.webId = undefined;
    });
    click();
    expectNoPatch();
  });

  it('sends nothing while the group is loading', () => {
    interceptGroup(otherGroup, [carol], 3000);
    addAuthElement();
    defineAuthElement(alice);
    addMembership();
    cy.get('solid-membership .leave');
    cy.get('solid-membership').invoke('attr', 'data-src', otherGroup);
    click();
    expectNoPatch();
    // once loaded, the new group is used
    cy.get('solid-membership .join');
    click();
    patchedMembers().should('deep.equal', [carol, alice]);
  });
});
