import { FederatedCatalogueDcpStore } from '../../../src/libs/store/impl/federated-catalogue-dcp/FederatedCatalogueDcpStore.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
import {
  type StoreConfig,
  StoreType,
} from '../../../src/libs/store/shared/types.ts';

const root = 'https://concurrent.example';
const context = {
  '@vocab': 'https://cdn.startinblox.com/owl#',
  ldp: 'http://www.w3.org/ns/ldp#',
};

/** A store of a user: every literal it is answered ends with the user name */
function userStore(user: string, { delay = 0, failing = '' } = {}) {
  const urls: string[] = [];
  const documents = {
    resource: { name: `resource ${user}` },
    parent: { child: { '@id': `${root}/child` } },
    child: { name: `child ${user}` },
    list: {
      '@type': 'http://www.w3.org/ns/ldp#Container',
      'http://www.w3.org/ns/ldp#contains': [
        { '@id': `${root}/member`, name: `member ${user}` },
      ],
    },
  };
  const store = new LdpStore({
    fetchMethod: async (input: RequestInfo) => {
      const url = String(input);
      const path = url.slice(root.length + 1);
      urls.push(path);
      await new Promise(resolve => setTimeout(resolve, delay));
      const body = { '@context': context, '@id': url, ...documents[path] };
      return new Response(JSON.stringify(body), {
        status: path === failing ? 403 : 200,
        headers: { 'content-type': 'application/ld+json' },
      });
    },
  });
  return { store, urls };
}

const load = (store: LdpStore, path: string): Promise<any> =>
  store.getData(`${root}/${path}`, context);

describe('stores loading the same address at the same time', () => {
  it('each get their own resource', () => {
    cy.wrap(null).then(async () => {
      const a = userStore('a');
      const b = userStore('b');
      const [first, second] = await Promise.all([
        load(a.store, 'resource'),
        load(b.store, 'resource'),
      ]);

      expect(await first.name).to.equal('resource a');
      expect(await second.name).to.equal('resource b');
      expect(a.urls).to.deep.equal(['resource']);
      expect(b.urls).to.deep.equal(['resource']);
    });
  });

  it('each get their own container', () => {
    cy.wrap(null).then(async () => {
      const lists = await Promise.all([
        load(userStore('a').store, 'list'),
        load(userStore('b').store, 'list'),
      ]);

      const names: string[] = [];
      for (const list of lists) {
        const [member] = await list['ldp:contains'];
        names.push(await member.name);
      }
      expect(names).to.deep.equal(['member a', 'member b']);
    });
  });

  it('each get their own nested property', () => {
    cy.wrap(null).then(async () => {
      const parents = await Promise.all([
        load(userStore('a').store, 'parent'),
        load(userStore('b').store, 'parent'),
      ]);
      const names = await Promise.all(
        parents.map(parent => parent['child.name']),
      );

      expect(names).to.deep.equal(['child a', 'child b']);
    });
  });

  // The failed answer comes first, then last
  for (const [failingDelay, otherDelay] of [
    [0, 100],
    [100, 0],
  ]) {
    it(`do not share a load which fails after ${failingDelay}ms`, () => {
      cy.wrap(null).then(async () => {
        const a = userStore('a', { delay: failingDelay, failing: 'resource' });
        const b = userStore('b', { delay: otherDelay });
        const [failed, loaded] = await Promise.all([
          load(a.store, 'resource'),
          load(b.store, 'resource'),
        ]);

        expect(failed).to.equal(null);
        expect(await loaded?.name).to.equal('resource b');
      });
    });
  }

  it('make one request for two calls in the same store', () => {
    cy.wrap(null).then(async () => {
      const a = userStore('a');
      const b = userStore('b');
      const results = await Promise.all(
        [a, a, b, b].map(({ store }) => load(store, 'resource')),
      );

      const names = await Promise.all(results.map(result => result.name));
      expect(names).to.deep.equal([
        'resource a',
        'resource a',
        'resource b',
        'resource b',
      ]);
      expect(a.urls).to.have.length(1);
      expect(b.urls).to.have.length(1);
    });
  });

  it('send resourceReady on the document, with the store', () => {
    cy.wrap(null).then(async () => {
      const a = userStore('a');
      const b = userStore('b');
      const details: any[] = [];
      const record = (event: any) => details.push(event.detail);
      document.addEventListener('resourceReady', record);
      await Promise.all([load(a.store, 'resource'), load(b.store, 'resource')]);
      document.removeEventListener('resourceReady', record);

      expect(details).to.have.length(2);
      for (const detail of details) {
        expect(detail).to.have.all.keys(
          'id',
          'resource',
          'fetchedResource',
          'store',
        );
        expect(detail.id).to.equal(`${root}/resource`);
      }
      expect(details.map(detail => detail.store)).to.have.members([
        a.store,
        b.store,
      ]);
    });
  });
});

describe('federated catalogue DCP stores of the same endpoint', () => {
  it('each use their own fetch function', () => {
    cy.wrap(null).then(async () => {
      const calls: string[] = [];
      const userDcpStore = (user: string) =>
        new FederatedCatalogueDcpStore({
          type: StoreType.FederatedCatalogueDcp,
          endpoint: root,
          fetchImpl: () => {
            calls.push(user);
            return Promise.resolve(new Response('[]'));
          },
        } as StoreConfig);
      await Promise.all([
        userDcpStore('a').getData({}),
        userDcpStore('b').getData({}),
      ]);

      expect(calls).to.deep.equal(['a', 'b']);
    });
  });
});
