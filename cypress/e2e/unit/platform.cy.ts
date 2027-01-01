import { AuthFetchResolver } from '../../../src/libs/store/auth/AuthFetchResolver.ts';
import { LocalKeycloakAuthManager } from '../../../src/libs/store/auth/LocalKeycloakAuthManager.ts';
import { LocalStorageCacheMetadataManager } from '../../../src/libs/store/cache/LocalStorageCacheMetadata.ts';
import { DataspaceConnectorStore } from '../../../src/libs/store/impl/dataspace-connector/DataspaceConnectorStore.ts';
import {
  FederatedCatalogueAPIWrapper,
  type KeycloakLoginOptions,
} from '../../../src/libs/store/impl/federated-catalogue/FederatedCatalogueAPIWrapper.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
import {
  createBrowserPlatform,
  createNodePlatform,
  platform,
} from '../../../src/libs/store/platform/index.ts';

const received = (target: EventTarget, dispatchOn: EventTarget) => {
  const details: unknown[] = [];
  const listener = (event: Event) =>
    details.push((event as CustomEvent).detail);
  target.addEventListener('platform-test', listener);
  dispatchOn.dispatchEvent(
    new CustomEvent('platform-test', { detail: { id: 'a' } }),
  );
  target.removeEventListener('platform-test', listener);
  return details;
};

describe('store platform', () => {
  describe('browser version', () => {
    const browser = createBrowserPlatform();

    afterEach(() => localStorage.removeItem('platform-test'));

    it('is the default in a browser', () => {
      expect(platform.events).to.equal(document);
      expect(platform.appEvents).to.equal(window);
      expect(platform.globals).to.equal(window);
    });

    it('sends events to the document and to the window', () => {
      expect(received(document, browser.events)).to.deep.equal([{ id: 'a' }]);
      expect(received(window, browser.appEvents)).to.deep.equal([{ id: 'a' }]);
    });

    it('uses the location and the language of the page', () => {
      expect(browser.baseUrl).to.equal(document.location.href);
      expect(browser.language).to.equal(window.navigator.language);
    });

    it('stores values in localStorage', () => {
      browser.storage.setItem('platform-test', 'value');
      expect(localStorage.getItem('platform-test')).to.equal('value');
      expect(browser.storage.getItem('platform-test')).to.equal('value');
      browser.storage.removeItem('platform-test');
      expect(localStorage.getItem('platform-test')).to.be.null;
    });

    it('finds the elements of the page', () => {
      expect(browser.querySelector('body')).to.equal(document.body);
    });
  });

  describe('Node version', () => {
    it('has its own event target', () => {
      const node = createNodePlatform();
      expect(received(node.events, node.events)).to.deep.equal([{ id: 'a' }]);
      expect(received(node.appEvents, node.appEvents)).to.have.length(1);
      expect(received(document, node.events)).to.be.empty;
    });

    it('has no base URL and English by default', () => {
      const node = createNodePlatform();
      expect(node.baseUrl).to.equal('');
      expect(node.language).to.equal('en');
    });

    it('takes a base URL and a language', () => {
      const node = createNodePlatform({
        baseUrl: 'https://example.org/',
        language: 'fr-FR',
      });
      expect(node.baseUrl).to.equal('https://example.org/');
      expect(node.language).to.equal('fr-FR');
    });

    it('stores values in memory, for one platform only', () => {
      const node = createNodePlatform();
      node.storage.setItem('platform-test', 'value');
      expect(node.storage.getItem('platform-test')).to.equal('value');
      expect(localStorage.getItem('platform-test')).to.be.null;
      expect(createNodePlatform().storage.getItem('platform-test')).to.be.null;
      node.storage.removeItem('platform-test');
      expect(node.storage.getItem('platform-test')).to.be.null;
    });

    it('has no page', () => {
      expect(createNodePlatform().querySelector('body')).to.be.null;
    });
  });

  describe('used by the store', () => {
    const node = createNodePlatform({ language: 'fr-FR' });
    const original = { ...platform };

    beforeEach(() => {
      // Replace the parts of the shared platform by the ones of Node
      Object.defineProperties(platform, Object.getOwnPropertyDescriptors(node));
    });

    afterEach(() => {
      for (const [name, value] of Object.entries(original))
        Object.defineProperty(platform, name, { value, configurable: true });
    });

    it('reads and saves the language through the platform', () => {
      const store = new LdpStore({ fetchMethod: fetch });
      localStorage.removeItem('language');
      expect(store._getLanguage()).to.equal('fr');
      store.selectLanguage('es');
      expect(node.storage.getItem('language')).to.equal('es');
      expect(store._getLanguage()).to.equal('es');
      expect(localStorage.getItem('language')).to.be.null;
    });

    it('keeps absolute ids when there is no base URL', () => {
      const store = new LdpStore({ fetchMethod: fetch });
      expect(store._getAbsoluteIri('https://example.org/a', null, '')).to.equal(
        'https://example.org/a',
      );
      expect(
        store._getAbsoluteIri('b', null, 'https://example.org/a/'),
      ).to.equal('https://example.org/a/b');
    });

    it('resolves getData with the events of the platform', async () => {
      const store = new LdpStore({
        fetchMethod: async () =>
          new Response(JSON.stringify({ '@id': 'https://example.org/a' }), {
            headers: { 'content-type': 'application/ld+json' },
          }),
      });
      const onDocument = cy.spy();
      const onPlatform = cy.spy();
      document.addEventListener('resourceReady', onDocument);
      node.events.addEventListener('resourceReady', onPlatform);
      const resource = await store.getData('https://example.org/a');
      document.removeEventListener('resourceReady', onDocument);
      expect(resource).to.not.be.null;
      expect(onPlatform).to.have.been.calledOnce;
      expect(onDocument).to.not.have.been.called;
    });

    it('keeps the federated catalogue cache in the platform storage', () => {
      const manager = new LocalStorageCacheMetadataManager('platform-test');
      manager.updateCache({ '@id': 'a' }, []);
      expect(node.storage.getItem('fc-cache-data-platformtest')).to.not.be.null;
      expect(localStorage.getItem('fc-cache-data-platformtest')).to.be.null;
    });
  });
});

describe('store platform, used by the other stores and authentication', () => {
  let node: ReturnType<typeof createNodePlatform>;
  const original = { ...platform };

  beforeEach(() => {
    node = createNodePlatform();
    Object.defineProperties(platform, Object.getOwnPropertyDescriptors(node));
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(original))
      Object.defineProperty(platform, name, { value, configurable: true });
  });

  it('keeps the language of the dataspace connector in the storage', () => {
    localStorage.removeItem('language');
    const { selectLanguage, _getLanguage } = DataspaceConnectorStore.prototype;
    expect(_getLanguage()).to.equal('en');
    selectLanguage('es');
    expect(node.storage.getItem('language')).to.equal('es');
    expect(_getLanguage()).to.equal('es');
    expect(localStorage.getItem('language')).to.be.null;
  });

  it('reads the token of the federated catalogue from the storage', () => {
    const token = { access_token: 'a', refresh_token: null, expires_at: 1 };
    node.storage.setItem('fc_token_state', JSON.stringify(token));
    const wrapper = new FederatedCatalogueAPIWrapper(
      { kc_url: '' } as KeycloakLoginOptions,
      'https://example.org',
    );
    expect((wrapper as any).tokenState).to.deep.equal(token);
  });

  it('finds no authentication element and does not watch the page', () => {
    const element = document.createElement('sib-auth');
    Object.assign(element, { getFetch: () => fetch });
    const waiting = AuthFetchResolver.waitForAuthElement(undefined, 50);
    document.body.appendChild(element);
    expect(AuthFetchResolver.findAuthElement()).to.be.null;
    return waiting
      .then(
        () => expect.fail('an element was found'),
        error => expect(error.message).to.contain('No auth element'),
      )
      .finally(() => element.remove());
  });

  it('gets no local Keycloak token without a page', () => {
    const manager = new LocalKeycloakAuthManager({
      authority: 'https://example.org/realms/a',
      clientId: 'a',
    });
    return manager.getAccessToken().then(token => {
      expect(token).to.be.null;
    });
  });
});
