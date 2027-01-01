import { IndexedDBCacheManager } from '../../../src/libs/store/cache/IndexedDb.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
import { StoreService } from '../../../src/libs/store/storeService.ts';

const root = 'https://coexist.example';
const context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  ldp: 'http://www.w3.org/ns/ldp#',
};

/** A store with its own data: every literal it serves ends with its name */
function namedStore(name: string, cacheManager?: IndexedDBCacheManager) {
  const urls: string[] = [];
  const documents = {
    parent: {
      child: { '@id': `${root}/child` },
      list: { '@id': `${root}/list` },
    },
    child: { name: `child ${name}`, friend: { '@id': `${root}/friend` } },
    friend: { name: `friend ${name}` },
    list: {
      '@type': 'http://www.w3.org/ns/ldp#Container',
      'http://www.w3.org/ns/ldp#contains': [{ '@id': `${root}/member` }],
    },
    member: { name: `member ${name}` },
  };
  const store = new LdpStore({
    cacheManager,
    fetchMethod: (input: RequestInfo) => {
      const url = String(input);
      urls.push(url);
      const body = {
        '@context': context,
        '@id': url,
        ...documents[url.slice(root.length + 1)],
      };
      const response = new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/ld+json' },
      });
      return Promise.resolve(response);
    },
  });
  return { name, store, urls };
}

// The tests run in order: the first ones need the default store not to exist
describe('several stores', { testIsolation: false }, () => {
  it('creates no store when custom-getter.ts is imported', async () => {
    let created = 0;
    const count = () => created++;
    window.addEventListener('sib-core:loaded', count);
    await import('../../../src/libs/store/impl/ldp/custom-getter.ts');
    window.removeEventListener('sib-core:loaded', count);

    expect(created).to.equal(0);
    expect(StoreService.getConfig()).to.be.null;
  });

  it('loads nested resources through the store of their parent', async () => {
    // Same URLs in both: one store after the other, each with its own cache
    for (const { name, store, urls } of [namedStore('a'), namedStore('b')]) {
      const parent: any = await store.getData(`${root}/parent`, context);

      expect(await parent['child.name']).to.equal(`child ${name}`);
      expect(await parent['child.friend.name']).to.equal(`friend ${name}`);
      const list: any = await parent.list;
      const [member] = await list['ldp:contains'];
      expect(await member.name).to.equal(`member ${name}`);
      expect(urls).to.include.members(
        ['parent', 'child', 'friend', 'list', 'member'].map(
          path => `${root}/${path}`,
        ),
      );
    }
    expect(StoreService.getConfig()).to.be.null;
  });

  it('gives its store to a resource rebuilt from a persistent cache', async () => {
    const writer = namedStore('writer', new IndexedDBCacheManager());
    await writer.store.cache.clear();
    await writer.store.getData(`${root}/parent`, context);

    const reader = namedStore('reader', new IndexedDBCacheManager());
    const parent: any = await reader.store.get(`${root}/parent`);

    expect(await parent['child.name']).to.equal('child reader');
    expect(reader.urls).to.deep.equal([`${root}/child`]);
    expect(StoreService.getConfig()).to.be.null;
    await reader.store.cache.clear();
  });

  it('uses the default store, once a property is read, if none is given', async () => {
    const { CustomGetter } = await import(
      '../../../src/libs/store/impl/ldp/custom-getter.ts'
    );
    const resource: any = new CustomGetter(
      `${root}/local`,
      {
        '@id': `${root}/local`,
        [`${context['@vocab']}child`]: { '@id': `${root}/child` },
      },
      context,
      {},
    ).getProxy();
    expect(StoreService.getConfig()).to.be.null;

    const { store } = namedStore('default');
    StoreService.init();
    (StoreService.getInstance() as LdpStore).fetch = store.fetch;

    expect(await resource['child.name']).to.equal('child default');
    expect(await StoreService.getInstance().get(`${root}/child`)).to.exist;
  });
});
