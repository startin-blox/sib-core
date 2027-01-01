import { IndexedDBCacheManager } from '../../../src/libs/store/cache/IndexedDb.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';

const context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  ldp: 'http://www.w3.org/ns/ldp#',
};
const url = 'https://pages.example/items/';
const page0 = { offset: 0, limit: 2 };
const page1 = { offset: 2, limit: 2 };
const search = (value: string) => ({ fields: ['name'], value });

/** Server of 6 items, named `a…` then `b…`, and the requests it received */
function fakeServer(ownIds: boolean) {
  const names = ['a0', 'a1', 'a2', 'b3', 'b4', 'b5'];
  const requests: string[] = [];
  const item = (name: string) => ({ '@id': `${url}${name}`, name });
  const fetchMethod = (iri: string, init: RequestInit = {}) => {
    const { pathname, searchParams, origin } = new URL(iri);
    if (init.method !== 'GET') return Promise.resolve(new Response('{}'));
    requests.push(iri);
    const name = pathname.split('/')[2];
    let body: object = { '@context': context, ...item(name) };
    if (!name) {
      const terms = searchParams.get('search-terms') ?? '';
      let list = names.filter(n => n.startsWith(terms));
      const offset = Number(searchParams.get('offset') ?? 0);
      const limit = Number(searchParams.get('limit') ?? list.length);
      list = list.slice(offset, offset + limit);
      body = {
        '@context': context,
        '@id': ownIds ? iri : `${origin}${pathname}`,
        '@type': 'ldp:Container',
        'ldp:contains': list.map(item),
      };
    }
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/ld+json' },
      }),
    );
  };
  return { requests, fetchMethod };
}

const names = async (resource: any) =>
  (await resource['ldp:contains']).map((r: any) => r['@id'].split('/').pop());

const caches = [
  ['InMemoryCacheManager', () => undefined],
  ['IndexedDBCacheManager', () => new IndexedDBCacheManager()],
] as const;

for (const [cacheName, createCache] of caches) {
  for (const ownIds of [false, true]) {
    const ids = ownIds ? 'an @id per page' : 'one @id for every page';

    describe(`pages in ${cacheName}, ${ids}`, () => {
      let server: ReturnType<typeof fakeServer>;
      let store: LdpStore;
      const newStore = () =>
        new LdpStore({
          cacheManager: createCache(),
          fetchMethod: server.fetchMethod as any,
        });
      const load = async (pagination?: any, searched?: any) =>
        names(
          await store.getData(
            url,
            context,
            undefined,
            undefined,
            false,
            pagination,
            searched,
          ),
        );

      beforeEach(async () => {
        await createCache()?.clear();
        server = fakeServer(ownIds);
        store = newStore();
      });

      it('gives each page its own items without a new request', async () => {
        expect(await load(page0)).to.deep.equal(['a0', 'a1']);
        expect(await load(page1)).to.deep.equal(['a2', 'b3']);
        expect(await load(page0)).to.deep.equal(['a0', 'a1']);
        expect(await load(page1)).to.deep.equal(['a2', 'b3']);
        expect(await names(await store.get(url, page0))).to.deep.equal([
          'a0',
          'a1',
        ]);
        expect(server.requests).to.have.length(2);
      });

      it('gives each search its own items without a new request', async () => {
        expect(await load(undefined, search('a'))).to.have.length(3);
        expect(await load(page0, search('b'))).to.deep.equal(['b3', 'b4']);
        expect(await load(undefined, search('a'))).to.deep.equal([
          'a0',
          'a1',
          'a2',
        ]);
        expect(await load(page0, search('b'))).to.deep.equal(['b3', 'b4']);
        expect(server.requests).to.have.length(2);
      });

      it('keeps the container apart from its pages', async () => {
        expect(await load()).to.have.length(6);
        expect(await load(page0)).to.have.length(2);
        expect(await load()).to.have.length(6);
        expect(await load(page0)).to.have.length(2);
        expect(server.requests).to.have.length(2);
      });

      const writes: [string, () => Promise<unknown>][] = [
        ['a creation', () => store.post({ name: 'new' }, url)],
        ['a change', () => store.patch({ name: 'x' }, `${url}a0`)],
        ['a deletion', () => store.delete(`${url}a0`)],
        ['clearCache', () => store.clearCache(url)],
      ];
      for (const [write, run] of writes) {
        it(`fetches the pages again after ${write}`, async () => {
          await load(page0);
          await load(page1);
          await run();
          // A deletion refreshes the containers without being awaited
          await new Promise(resolve => setTimeout(resolve, 200));
          const before = server.requests.length;
          await load(page0);
          await load(page1);
          await load(page0);
          const pages = server.requests
            .slice(before)
            .filter(iri => iri.includes('limit='));
          expect(pages).to.have.length(2);
        });
      }

      if (cacheName === 'IndexedDBCacheManager') {
        it('still knows the pages after a reload', async () => {
          await load(page0);
          await load(page1);
          store = newStore();
          expect(await load(page0)).to.deep.equal(['a0', 'a1']);
          expect(server.requests).to.have.length(2);
          await store.patch({ name: 'x' }, `${url}a0`);
          const before = server.requests.length;
          await load(page1);
          expect(server.requests.slice(before)).to.have.length(1);
        });
      }
    });
  }
}
