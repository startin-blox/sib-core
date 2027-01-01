import PubSub from 'pubsub-js';
import { DataspaceConnectorStore } from '../../../src/libs/store/impl/dataspace-connector/DataspaceConnectorStore.ts';
import { FederatedCatalogueDcpStore } from '../../../src/libs/store/impl/federated-catalogue-dcp/FederatedCatalogueDcpStore.ts';
import { FederatedCatalogueStore } from '../../../src/libs/store/impl/federated-catalogue/FederatedCatalogueStore.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
import {
  type ResourceState,
  bindResource,
} from '../../../src/libs/store/shared/bind-resource.ts';
import { StoreType } from '../../../src/libs/store/shared/types.ts';

const ID = 'https://example.org/users/1/';
const CONTEXT = { '@vocab': 'https://example.org/vocab#' };

const pause = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms));

/** Wait until the condition holds, for five seconds at most. */
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 250 && !condition(); i++) await pause(20);
  expect(condition(), 'condition').to.be.true;
};

/** A server with one resource, which `server` changes. */
const fakeServer = () => {
  const server = {
    name: 'Ada',
    status: 200,
    deleteStatus: 204,
    gets: 0,
    hold: undefined as Promise<void> | undefined,
    fetch: async (_input: RequestInfo, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        if (server.deleteStatus < 300) server.status = 404;
        return new Response(null, { status: server.deleteStatus });
      }
      if (init?.method !== 'GET') {
        server.name = JSON.parse(init?.body as string).name;
        return new Response(null, { status: 200 });
      }
      server.gets++;
      await server.hold;
      return new Response(
        JSON.stringify({
          '@context': CONTEXT,
          '@id': ID,
          name: server.name,
        }),
        {
          status: server.status,
          headers: { 'content-type': 'application/ld+json' },
        },
      );
    },
  };
  return server;
};

const setup = () => {
  const server = fakeServer();
  const store = new LdpStore({ fetchMethod: server.fetch });
  const bind = (id = ID) => {
    const states: string[] = [];
    const last: { state?: ResourceState } = {};
    const stop = bindResource(store, id, async state => {
      last.state = state;
      const name =
        state.status === 'ready' ? `:${await state.resource.name}` : '';
      states.push(state.status + name);
    });
    return { states, last, stop };
  };
  return { server, store, bind };
};

describe('store.subscribe and bindResource', () => {
  it('reports the load, then an update', async () => {
    const { store, bind } = setup();
    const { states, stop } = bind();
    await until(() => states.length === 2);

    await store.patch({ '@context': CONTEXT, name: 'Grace' }, ID);
    await until(() => states.length === 3);

    expect(states).to.deep.equal(['loading', 'ready:Ada', 'ready:Grace']);
    stop();
  });

  it('reports a deletion, without publishing it to the components', async () => {
    const { store, bind } = setup();
    const published: string[] = [];
    const token = PubSub.subscribe(ID, id => published.push(id));
    const { states, stop } = bind();
    await until(() => states.length === 2);

    await store.delete(ID);
    await until(() => states.length === 3);
    await pause();

    expect(states[2]).to.equal('empty');
    expect(await store.get(ID)).to.be.null;
    expect(published).to.be.empty;
    PubSub.unsubscribe(token);
    stop();
  });

  it('keeps the resource when the deletion is refused', async () => {
    const { server, store, bind } = setup();
    server.deleteStatus = 403;
    const { states, stop } = bind();
    await until(() => states.length === 2);

    await store.delete(ID);
    await pause();

    expect(states).to.deep.equal(['loading', 'ready:Ada']);
    expect(await store.get(ID)).to.exist;
    stop();
  });

  it('serves two subscribers, each until it ends its subscription', async () => {
    const { store } = setup();
    const calls: string[] = [];
    const callback = (id: string) => calls.push(id);
    const first = store.subscribe(ID, callback);
    const second = store.subscribe(ID, callback);

    store.notifyResources([ID]);
    await pause();
    expect(calls).to.deep.equal([ID, ID]);

    first();
    first(); // ending it twice does not end the other one
    store.notifyResources([ID]);
    await pause();
    expect(calls).to.have.length(3);

    second();
    expect(store.subscriptions.size).to.equal(0);
  });

  it('matches ids exactly', async () => {
    const { store } = setup();
    const calls: string[] = [];
    const stop = store.subscribe('https://example', id => calls.push(id));

    store.notifyResources([ID]);
    await pause();

    expect(calls).to.be.empty;
    stop();
  });

  it('reports nothing after the end of a subscription during a load', async () => {
    const { server, store, bind } = setup();
    let release = () => {};
    server.hold = new Promise(resolve => {
      release = resolve;
    });
    const { states, stop } = bind();
    await until(() => server.gets === 1);

    stop();
    expect(store.subscriptions.size).to.equal(0);
    release();
    await until(() => store.loadingList.size === 0);
    store.notifyResources([ID]);
    await pause();

    expect(states).to.deep.equal(['loading']);
    expect(server.gets).to.equal(1);
  });

  it('reports an error, then the resource once it can be loaded', async () => {
    const { server, store, bind } = setup();
    server.status = 500;
    const { states, last, stop } = bind();
    await until(() => states.length === 2);
    expect(states[1]).to.equal('error');
    expect((last.state as { error: Error }).error.message).to.equal('HTTP 500');

    server.status = 200;
    store.notifyResources([ID]);
    await until(() => states.length === 3);

    expect(states[2]).to.equal('ready:Ada');
    stop();
  });

  it('reports an error when the network fails', async () => {
    const store = new LdpStore({
      fetchMethod: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    const states: ResourceState[] = [];
    const stop = bindResource(store, ID, state => states.push(state));

    await until(() => states.length === 2);

    expect(states[1].status).to.equal('error');
    stop();
  });

  it('reports a missing resource and an empty container as empty', async () => {
    const missing = setup();
    missing.server.status = 404;
    const { states, stop } = missing.bind();
    await until(() => states.length === 2);
    expect(states[1]).to.equal('empty');
    stop();

    const container = 'https://example.org/users/';
    const store = new LdpStore({
      fetchMethod: async () =>
        new Response(
          JSON.stringify({
            '@context': { ldp: 'http://www.w3.org/ns/ldp#' },
            '@id': container,
            '@type': 'ldp:Container',
            'ldp:contains': [],
          }),
          { headers: { 'content-type': 'application/ld+json' } },
        ),
    });
    const seen: string[] = [];
    const end = bindResource(store, container, state =>
      seen.push(state.status),
    );
    await until(() => seen.length === 2);
    expect(seen[1]).to.equal('empty');
    end();
  });

  it('keeps nothing once every subscriber left', async () => {
    const { store, bind } = setup();
    const added = cy.spy(document, 'addEventListener');
    const removed = cy.spy(document, 'removeEventListener');
    const bindings = [bind(), bind()];
    await until(() => bindings.every(b => b.states.length === 2));

    for (const binding of bindings) binding.stop();
    await pause();

    expect(store.subscriptions.size).to.equal(0);
    expect(removed.callCount).to.equal(added.callCount);
  });
});

describe('subscriptions of the other store types', () => {
  it('FederatedCatalogueDcpStore reports an error, then local data', async () => {
    const store = new FederatedCatalogueDcpStore({
      type: StoreType.FederatedCatalogueDcp,
      endpoint: 'https://dcp.example.org',
      fetchImpl: () => Promise.reject(new Error('down')),
    } as any);
    const id = 'store://local.https://dcp.example.org.default';
    const states: string[] = [];
    const stop = bindResource(store, id, state => states.push(state.status));
    await until(() => states.length === 2);
    expect(states[1]).to.equal('error');

    await store.setLocalData({ 'ldp:contains': [{ '@id': 'a' }] }, id);
    await until(() => states.length === 3);
    stop();

    expect(store.subscriptions.size).to.equal(0);
  });

  it('FederatedCatalogueStore reports local data', async () => {
    const store = new FederatedCatalogueStore({
      type: StoreType.FederatedCatalogue,
      endpoint: 'https://fc.example.org',
    });
    const calls: string[] = [];
    const stop = store.subscribe('a', id => calls.push(id));

    await store.initLocalDataSourceContainer('a');
    await pause();
    expect(calls, 'a container which is not filled yet').to.be.empty;

    await store.setLocalData({}, 'a');
    await pause();
    stop();
    store.disconnectedCallback();

    expect(calls).to.deep.equal(['a']);
    expect(store.subscriptions.size).to.equal(0);
  });

  it('DataspaceConnectorStore reports a cached resource and a deletion', async () => {
    const store = new DataspaceConnectorStore({
      type: StoreType.DataspaceConnector,
      catalogEndpoint: 'https://edc.example.org/catalog/request',
      contractNegotiationEndpoint: 'https://edc.example.org/negotiations',
      transferProcessEndpoint: 'https://edc.example.org/transfers',
      authMethod: 'bearer',
      bearerToken: 'test',
    } as any);
    (store as any)._fetch = async () => new Response('{}');
    const calls: string[] = [];
    const stop = store.subscribe('policy', id => calls.push(id));

    await store.cacheResource('policy', { '@id': 'policy' });
    await pause();
    await store.deletePolicy('policy');
    await pause();
    stop();

    expect(calls).to.deep.equal(['policy', 'policy']);
    expect(store.subscriptions.size).to.equal(0);
  });
});
