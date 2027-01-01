import { InMemoryCacheManager } from '../../../src/libs/store/cache/InMemory.ts';
import { IndexedDBCacheManager } from '../../../src/libs/store/cache/IndexedDb.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
import {
  type ResourceState,
  bindResource,
} from '../../../src/libs/store/shared/bind-resource.ts';

const ID = 'https://example.org/users/1/';
const LIST = 'https://example.org/users/';
const CONTEXT = {
  '@vocab': 'https://example.org/vocab#',
  ldp: 'http://www.w3.org/ns/ldp#',
};

const pause = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms));

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 250 && !condition(); i++) await pause(20);
  expect(condition(), 'condition').to.be.true;
};

const fakeServer = () => {
  const server = {
    name: 'Ada',
    nickname: 'Countess' as string | undefined,
    status: 200,
    offline: false,
    gets: 0,
    hold: undefined as Promise<void> | undefined,
    fetch: async (input: RequestInfo, init?: RequestInit) => {
      if (server.offline) throw new TypeError('Failed to fetch');
      if (init?.method !== 'GET') return new Response(null, { status: 200 });
      server.gets++;
      const { name, nickname, status } = server;
      await server.hold;
      const user = { '@id': ID, name, nickname };
      const body = String(input).startsWith(ID)
        ? user
        : { '@id': LIST, '@type': 'ldp:Container', 'ldp:contains': [user] };
      return new Response(JSON.stringify({ '@context': CONTEXT, ...body }), {
        status,
        headers: { 'content-type': 'application/ld+json' },
      });
    },
  };
  return server;
};

let databases = 0;
const caches = {
  InMemory: () => new InMemoryCacheManager(),
  // Every entry is expired at once, so that each load asks the server
  'expired IndexedDB': () =>
    new IndexedDBCacheManager({
      databaseName: `read-policy-${Date.now()}-${databases++}`,
      maxAge: -1,
    }),
};

const setup = (
  readPolicy?: 'network-first' | 'stale-while-revalidate',
  cacheManager = caches.InMemory() as InMemoryCacheManager | any,
) => {
  const server = fakeServer();
  const store = new LdpStore({
    fetchMethod: server.fetch,
    cacheManager,
    readPolicy,
  });
  const name = async (id = ID) => {
    const resource: any = await store.getData(id, CONTEXT);
    return resource ? await resource.name : null;
  };
  const bind = (id = ID) => {
    const states: string[] = [];
    const stop = bindResource(store, id, async (state: ResourceState) => {
      const value =
        state.status === 'ready' ? `:${await state.resource.name}` : '';
      const stale = 'stale' in state && state.stale ? ' (stale)' : '';
      states.push(state.status + value + stale);
    });
    return { states, stop };
  };
  return { server, store, name, bind };
};

describe('read from the cache while offline', () => {
  for (const readPolicy of [
    'network-first',
    'stale-while-revalidate',
  ] as const) {
    for (const failure of ['offline', 500] as const) {
      it(`${readPolicy}: keeps the expired copy, marked stale (${failure})`, async () => {
        const { server, store, name } = setup(
          readPolicy,
          caches['expired IndexedDB'](),
        );
        expect(await name()).to.equal('Ada');
        expect(store.isStale(ID)).to.be.false;

        if (failure === 'offline') server.offline = true;
        else server.status = failure;
        expect(await name()).to.equal('Ada');
        await until(() => store.isStale(ID));
        expect(await name()).to.equal('Ada');

        server.offline = false;
        server.status = 200;
        await pause(100);
        await name();
        await until(() => !store.isStale(ID));
      });
    }
  }

  it('answers a failed forced fetch with the cache, without error', async () => {
    const { server, store, name } = setup();
    await name();
    server.offline = true;

    const resource: any = await store.getData(
      ID,
      CONTEXT,
      undefined,
      undefined,
      true,
    );
    expect(await resource.name).to.equal('Ada');
    expect(store.isStale(ID)).to.be.true;
  });

  it('has nothing to answer for a resource never seen', async () => {
    const { server, store, name } = setup();
    server.offline = true;
    expect(await name()).to.be.null;
    expect(store.isStale(ID)).to.be.false;
  });

  it('does not answer a request with its own headers from the cache', async () => {
    const { server, store, name } = setup();
    await name();
    server.offline = true;
    const resource = await store.getData(
      ID,
      CONTEXT,
      undefined,
      undefined,
      true,
      undefined,
      undefined,
      { 'DSP-AGREEMENT-ID': 'agreement' },
    );
    expect(resource).to.be.null;
  });

  for (const status of [401, 403, 404, 410]) {
    for (const [cacheName, cache] of Object.entries(caches)) {
      it(`removes the resource on ${status} (${cacheName})`, async () => {
        const { server, store } = setup('network-first', cache());
        await store.getData(ID, CONTEXT);
        server.status = status;

        const resource = await store.getData(
          ID,
          CONTEXT,
          undefined,
          undefined,
          true,
        );
        expect(resource).to.be.null;
        expect(await store.get(ID)).to.be.null;

        server.offline = true;
        expect(await store.getData(ID, CONTEXT)).to.be.null;
      });
    }

    it(`removes the resource when a revalidation gets ${status}`, async () => {
      const { server, store, bind } = setup('stale-while-revalidate');
      await store.getData(ID, CONTEXT);
      server.status = status;

      const { states, stop } = bind();
      const gone = status === 404 || status === 410 ? 'empty' : 'error';
      await until(() => states[states.length - 1] === gone);
      expect(states).to.deep.equal(['loading', 'ready:Ada', gone]);
      expect(await store.get(ID)).to.be.null;
      stop();
    });
  }

  describe('stale-while-revalidate', () => {
    for (const [cacheName, cache] of Object.entries(caches)) {
      it(`answers from the cache, then notifies a change (${cacheName})`, async () => {
        const { server, store, bind } = setup(
          'stale-while-revalidate',
          cache(),
        );
        await store.getData(ID, CONTEXT);
        server.name = 'Grace';
        server.nickname = undefined;

        const { states, stop } = bind();
        await until(() => states.some(s => s.startsWith('ready:Grace')));
        expect(states[1]).to.match(/^ready:Ada/);
        expect(store.isStale(ID)).to.be.false;
        // A removed property does not survive the refresh
        const resource: any = await store.get(ID);
        expect(await resource.nickname).to.be.undefined;
        await pause(200);
        expect(server.gets).to.equal(2);
        stop();
      });
    }

    it('does not wait for the server', async () => {
      const { server, name } = setup('stale-while-revalidate');
      await name();
      server.hold = new Promise(() => {});
      expect(await name()).to.equal('Ada');
    });

    it('notifies nothing when nothing changed', async () => {
      const { server, store, name } = setup('stale-while-revalidate');
      await name();
      let notified = 0;
      store.subscribe(ID, () => notified++);
      await name();
      await until(() => server.gets === 2);
      await pause(200);
      expect(notified).to.equal(0);
    });

    it('does not loop on data which differs on each answer', async () => {
      const { server } = setup();
      let version = 0;
      const { fetch } = server;
      const store = new LdpStore({
        readPolicy: 'stale-while-revalidate',
        fetchMethod: (input, init) => {
          server.name = `v${version++}`;
          return fetch(input, init);
        },
      });
      await store.getData(ID, CONTEXT);
      const stop = bindResource(store, ID, () => {});
      await pause(500);
      expect(version).to.equal(2);
      stop();
    });

    it('notifies the container of an item which changed', async () => {
      const { server, store } = setup('stale-while-revalidate');
      await store.getData(LIST, CONTEXT);
      let notified = 0;
      store.subscribe(LIST, () => notified++);

      server.name = 'Grace';
      await store.getData(LIST, CONTEXT);
      await until(() => notified === 1);
      const item: any = await store.get(ID);
      expect(await item.name).to.equal('Grace');
    });

    it('drops an answer which a write made out of date', async () => {
      const { server, store, name } = setup('stale-while-revalidate');
      await name();
      let release = () => {};
      server.hold = new Promise(resolve => {
        release = resolve;
      });
      await name(); // the revalidation reads 'Ada', and is held
      await until(() => server.gets === 2);

      server.hold = undefined;
      server.name = 'Grace';
      await store.patch({ '@context': CONTEXT, name: 'Grace' }, ID);
      release();
      await pause(200);
      const resource: any = await store.get(ID);
      expect(await resource.name).to.equal('Grace');
    });
  });

  it('keeps asking only for missing data by default', async () => {
    const { server, name } = setup();
    await name();
    await name();
    await pause(100);
    expect(server.gets).to.equal(1);
  });

  it('takes the read policy from the options applied later', async () => {
    const server = fakeServer();
    const store = new LdpStore({ fetchMethod: server.fetch });
    expect(
      store.applyOptions({ readPolicy: 'stale-while-revalidate' }),
    ).to.deep.equal([]);
    await store.getData(ID, CONTEXT);
    await store.getData(ID, CONTEXT);
    await until(() => server.gets === 2);
  });
});
