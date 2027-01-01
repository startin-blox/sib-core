/**
 * The login of the store: the auth element of the page when it is missing,
 * late or failing, and the tokens of a local Keycloak.
 */
import {
  findAuthElement,
  getAuthFetch,
  onAuthActivated,
  waitForAuthElement,
} from '../../../src/libs/store/auth/AuthFetchResolver.ts';
import { LocalKeycloakAuthManager } from '../../../src/libs/store/auth/LocalKeycloakAuthManager.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';

/** Adds an element to the page of the spec, where the store looks for it. */
function addElement(name: string, properties: object = {}) {
  const element = Object.assign(document.createElement(name), properties);
  document.body.append(element);
  return element;
}

const removeElements = () => {
  for (const element of document.querySelectorAll(
    'sib-auth, sib-auth-oidc, x-auth, x-late',
  ))
    element.remove();
};

const activate = (detail: object, name = 'sib-auth:activated') =>
  document.dispatchEvent(new CustomEvent(name, { detail }));

/** What `console.warn` is given while `run` runs. */
async function warningsOf(run: () => unknown): Promise<any[][]> {
  const calls: any[][] = [];
  const original = console.warn;
  console.warn = (...args: any[]) => {
    calls.push(args);
  };
  try {
    await run();
  } finally {
    console.warn = original;
  }
  return calls;
}

describe('the auth element of the page', () => {
  beforeEach(removeElements);
  afterEach(removeElements);

  it('is not found when there is none, or one which cannot fetch', () => {
    expect(findAuthElement()).to.equal(null);
    addElement('sib-auth');
    expect(findAuthElement()).to.equal(null);
  });

  it('is the OIDC one when there are two', () => {
    addElement('sib-auth', { getFetch: () => fetch });
    const oidc = addElement('sib-auth-oidc', { getFetch: () => fetch });
    expect(findAuthElement()).to.equal(oidc);
  });

  it('gives its fetch', () => {
    const authFetch = async () => new Response('');
    addElement('x-auth', { getFetch: () => authFetch });
    expect(getAuthFetch(['x-auth'])).to.equal(authFetch);
  });

  it('is replaced by the fetch of the page when it fails', () => {
    cy.wrap(null).then(async () => {
      const original = window.fetch;
      const asked: string[] = [];
      window.fetch = input => {
        asked.push(String(input));
        return Promise.resolve(new Response(''));
      };
      try {
        await getAuthFetch()('https://pod.example/none');

        const element = addElement('sib-auth', { getFetch: () => undefined });
        await getAuthFetch()('https://pod.example/undefined');

        const failure = new Error('Not logged in.');
        Object.assign(element, {
          getFetch: () => {
            throw failure;
          },
        });
        const warnings = await warningsOf(() =>
          getAuthFetch()('https://pod.example/failing'),
        );

        expect(warnings).to.have.length(1);
        expect(warnings[0][1]).to.equal(failure);
        expect(asked).to.deep.equal([
          'https://pod.example/none',
          'https://pod.example/undefined',
          'https://pod.example/failing',
        ]);
      } finally {
        window.fetch = original;
      }
    });
  });

  it('tells about its activation until told to stop', () => {
    const fetches: unknown[] = [];
    const stop = onAuthActivated(event => fetches.push(event.detail.fetch));

    activate({});
    activate({ fetch: 'not a function' });
    expect(fetches).to.have.length(0);

    activate({ fetch });
    expect(fetches).to.deep.equal([fetch]);

    stop();
    activate({ fetch });
    expect(fetches).to.have.length(1);
  });

  it('is waited for', () => {
    cy.wrap(null).then(async () => {
      const present = addElement('sib-auth', { getFetch: () => fetch });
      expect(await waitForAuthElement()).to.equal(present);

      const waiting = waitForAuthElement(['x-auth'], 2000);
      addElement('x-late');
      const late = addElement('x-auth', { getFetch: () => fetch });
      expect(await waiting).to.equal(late);
    });
  });

  it('is not waited for after the time limit', () => {
    cy.wrap(null).then(async () => {
      const error = await waitForAuthElement(['x-auth'], 20).then(
        () => undefined,
        error => error,
      );
      expect(error).to.be.instanceOf(Error);
      expect(error.message).to.equal(
        'No auth element found with selectors: x-auth',
      );
    });
  });
});

describe('the login of the LDP store', () => {
  const user = { webId: 'https://pod.example/users/1' };

  beforeEach(removeElements);
  afterEach(removeElements);

  it('has no session without an auth element', () => {
    cy.wrap(null).then(async () => {
      const store = new LdpStore({});
      expect(store.session).to.equal(undefined);
      expect(await store.getSession()).to.equal(undefined);
      store.disconnectedCallback();
    });
  });

  it('has the session of an element added after the store', () => {
    cy.wrap(null).then(async () => {
      const store = new LdpStore({});
      const element = addElement('sib-auth', {
        getFetch: () => fetch,
        session: Promise.resolve(user),
      });
      expect(await store.getSession()).to.equal(user);

      // A login made later
      Object.assign(element, { session: Promise.resolve(null) });
      expect(await store.getSession()).to.equal(null);
      store.disconnectedCallback();
    });
  });

  it('fails like the session of the element', () => {
    cy.wrap(null).then(async () => {
      const failure = new Error('The login failed.');
      const session = Promise.reject(failure);
      session.catch(() => {});
      addElement('sib-auth', { getFetch: () => fetch, session });
      const store = new LdpStore({});
      const error = await store.getSession().then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(error).to.equal(failure);
      store.disconnectedCallback();
    });
  });

  it('prefers the session it is given', () => {
    cy.wrap(null).then(async () => {
      addElement('sib-auth', {
        getFetch: () => fetch,
        session: Promise.resolve(null),
      });
      const store = new LdpStore({ session: Promise.resolve(user) });
      expect(await store.getSession()).to.equal(user);
      store.disconnectedCallback();
    });
  });

  it('asks with the fetch of the activation, until disconnected', () => {
    cy.wrap(null).then(async () => {
      const asked: string[] = [];
      const fetchOf = (name: string) => () => {
        asked.push(name);
        return Promise.resolve(new Response(null, { status: 204 }));
      };
      const store = new LdpStore({});

      activate({ fetch: fetchOf('first') });
      await store.fetchAuthn('https://pod.example/1', {});
      expect(asked).to.deep.equal(['first']);

      store.disconnectedCallback();
      activate({ fetch: fetchOf('second') });
      await store.fetchAuthn('https://pod.example/2', {});
      expect(asked).to.deep.equal(['first', 'first']);
    });
  });
});

describe('LocalKeycloakAuthManager', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const userOf = (sub: string, lifetime: number) => ({
    access_token: `token-${sub}`,
    expires_at: now() + lifetime,
    profile: { sub },
  });

  /** A manager whose silent login answers `signIn`, without any Keycloak. */
  async function managerOf(signIn: () => Promise<any>) {
    const manager = new LocalKeycloakAuthManager({
      authority: 'https://keycloak.example/realms/local',
      clientId: 'app',
    });
    await manager.initialize();
    const oidc = (manager as any).userManager;
    let attempts = 0;
    oidc.signinSilent = () => {
      attempts++;
      return signIn();
    };
    return { manager, oidc, attempts: () => attempts };
  }

  it('is initialized once, with the page of the application', () => {
    cy.wrap(null).then(async () => {
      const manager = new LocalKeycloakAuthManager({
        authority: 'https://keycloak.example/realms/local',
        clientId: 'app',
      });
      await Promise.all([manager.initialize(), manager.initialize()]);
      const oidc = (manager as any).userManager;
      await manager.initialize();

      expect((manager as any).userManager).to.equal(oidc);
      expect(oidc.settings.client_id).to.equal('app');
      expect(oidc.settings.scope).to.equal('openid profile');
      expect(oidc.settings.silent_redirect_uri).to.equal(
        `${window.location.origin}/silent-callback.html`,
      );
      manager.dispose();
    });
  });

  it('asks for a token once, until it expires soon', () => {
    cy.wrap(null).then(async () => {
      const users = [userOf('long', 3600), userOf('short', 30)];
      const { manager, oidc, attempts } = await managerOf(async () =>
        users.shift(),
      );
      expect(manager.isTokenValid()).to.equal(false);
      expect(manager.getUserSubject()).to.equal(null);

      expect(await manager.getAccessToken()).to.equal('token-long');
      expect(await manager.getAccessToken()).to.equal('token-long');
      expect(attempts()).to.equal(1);
      expect(manager.isTokenValid()).to.equal(true);
      expect(manager.getUserSubject()).to.equal('long');
      expect(manager.getUserProfile()).to.deep.equal({ sub: 'long' });

      // A token with less than a minute left is asked for again
      await oidc.events.load(userOf('ending', 30));
      expect(manager.isTokenValid()).to.equal(false);
      expect(await manager.getAccessToken()).to.equal('token-short');
      expect(attempts()).to.equal(2);
      manager.dispose();
    });
  });

  it('has no token when the silent login fails or gives nobody', () => {
    cy.wrap(null).then(async () => {
      const failure = new Error('login_required');
      const failing = await managerOf(() => Promise.reject(failure));
      let token: string | null = 'none yet';
      const warnings = await warningsOf(async () => {
        token = await failing.manager.getAccessToken();
      });
      expect(token).to.equal(null);
      expect(warnings[0][1]).to.equal(failure);
      failing.manager.dispose();

      const nobody = await managerOf(async () => null);
      expect(await nobody.manager.getAccessToken()).to.equal(null);
      expect(nobody.manager.isTokenValid()).to.equal(false);
      nobody.manager.dispose();
    });
  });

  it('forgets the user of a session which is cleared', () => {
    cy.wrap(null).then(async () => {
      const { manager, oidc } = await managerOf(async () =>
        userOf('ada', 3600),
      );
      await manager.getAccessToken();
      const failure = new Error('The storage is full.');
      oidc.removeUser = () => Promise.reject(failure);

      const warnings = await warningsOf(() => manager.clearSession());

      expect(warnings[0][1]).to.equal(failure);
      expect(manager.getUserProfile()).to.equal(null);
      manager.dispose();
    });
  });

  it('follows the renewals of the login, until disposed of', () => {
    cy.wrap(null).then(async () => {
      const { manager, oidc } = await managerOf(async () => null);

      await oidc.events.load(userOf('renewed', 3600));
      expect(manager.getUserSubject()).to.equal('renewed');
      await oidc.events._raiseUserSignedOut();
      expect(manager.getUserSubject()).to.equal(null);

      manager.dispose();
      await oidc.events.load(userOf('too late', 3600));
      expect(manager.getUserSubject()).to.equal(null);
      await oidc.events.unload();
    });
  });

  it('does not renew the login anymore once disposed of', () => {
    cy.wrap(null).then(async () => {
      const { manager, oidc, attempts } = await managerOf(async () => null);
      manager.dispose();

      // A login which ends within a minute is renewed a second later
      await oidc.events.load({ ...userOf('ada', 30), expires_in: 30 });
      await new Promise(resolve => setTimeout(resolve, 2500));

      expect(attempts()).to.equal(0);
      await oidc.events.unload();
    });
  });
});
