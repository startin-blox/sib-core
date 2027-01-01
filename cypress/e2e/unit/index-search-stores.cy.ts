/**
 * Index searches which run at the same time: each one asks for its indexes and
 * resources with the fetch function of its store and with its own headers.
 */

const DATA = 'http://0.0.0.0:3000/examples/data/ai/cypress';
const ROOT_INDEX = `${DATA}/3DObjects-index.jsonld`;
const TITLE_INDEX = `${DATA}/3DObjects-title-index.jsonld`;
const CAS_INDEX = `${DATA}/titles/cas.jsonld`;

type Request = { url: string; identity: string; agreement?: string };

const search = (store: any, agreementId?: string) =>
  store.queryIndex({
    dataSrcIndex: ROOT_INDEX,
    dataRdfType: 'tc:3DObject',
    filterValues: { 'tc:title': { value: 'cas' } },
    ...(agreementId ? { dspHeaders: { agreementId } } : {}),
  });

const ids = (resources: any[]) =>
  resources.map(resource => resource['@id']).sort();

/**
 * A store which records its requests. Its first `held` requests wait for each
 * other, so that the searches surely run at the same time.
 */
const addStore = (
  win: any,
  identity: string,
  requests: Request[],
  wait: () => Promise<void>,
  forbidden?: string,
) =>
  // StoreService gives the same LDP store to every name
  new win.sibStore.constructor({
    fetchMethod: async (url: string, init: any) => {
      requests.push({
        url: String(url),
        identity,
        agreement: init?.headers?.['DSP-AGREEMENT-ID'],
      });
      await wait();
      if (String(url) === forbidden)
        return new win.Response('', { status: 403 });
      return win.fetch(url, init);
    },
  });

/** Nothing is answered before `count` requests are waiting. */
const together = (count: number) => {
  let waiting = 0;
  let release: () => void;
  const released = new Promise<void>(resolve => {
    release = resolve;
  });
  return () => {
    if (++waiting === count) release();
    return released;
  };
};

const urls = (requests: Request[]) => requests.map(r => r.url).sort();

describe('index searches at the same time', { testIsolation: false }, () => {
  before(() => {
    cy.visit('/examples/e2e/store.html');
  });

  it('keeps the identity of each store', () => {
    cy.window().then(async (win: any) => {
      const requests: Request[] = [];
      const wait = together(2);
      const alice = addStore(win, 'alice', requests, wait);
      const bob = addStore(win, 'bob', requests, wait);

      const [ofAlice, ofBob] = await Promise.all([search(alice), search(bob)]);

      expect(ofAlice).to.have.length(9);
      expect(ids(ofBob)).to.deep.equal(ids(ofAlice));
      const byAlice = requests.filter(r => r.identity === 'alice');
      const byBob = requests.filter(r => r.identity === 'bob');
      // 3 levels of indexes and 9 resources, each asked for by both
      expect(urls(byAlice)).to.include.members([
        ROOT_INDEX,
        TITLE_INDEX,
        CAS_INDEX,
      ]);
      expect(
        urls(byAlice).filter(u => u.includes('/3DObjects/')),
      ).to.have.length(9);
      expect(urls(byBob)).to.deep.equal(urls(byAlice));
    });
  });

  it('keeps the headers of each search of one store', () => {
    cy.window().then(async (win: any) => {
      const requests: Request[] = [];
      const store = addStore(win, 'carol', requests, together(2));

      const [first, second] = await Promise.all([
        search(store, 'first'),
        search(store, 'second'),
      ]);

      expect(first).to.have.length(9);
      expect(ids(second)).to.deep.equal(ids(first));
      const ofFirst = requests.filter(r => r.agreement === 'first');
      const ofSecond = requests.filter(r => r.agreement === 'second');
      expect(ofFirst.length + ofSecond.length).to.equal(requests.length);
      expect(urls(ofFirst)).to.include.members([
        ROOT_INDEX,
        TITLE_INDEX,
        CAS_INDEX,
      ]);
      expect(
        urls(ofFirst).filter(u => u.includes('/3DObjects/')),
      ).to.have.length(9);
      expect(urls(ofSecond)).to.deep.equal(urls(ofFirst));

      // A search without headers sends none of the previous ones
      requests.length = 0;
      await search(store);
      expect(requests).not.to.have.length(0);
      expect(requests.filter(r => r.agreement)).to.have.length(0);
    });
  });

  it('does not tell a search about the failures of another one', () => {
    cy.window().then(async (win: any) => {
      const requests: Request[] = [];
      const wait = together(2);
      const refused = addStore(win, 'dave', requests, wait, CAS_INDEX);
      const allowed = addStore(win, 'erin', requests, wait);
      const warn = cy.spy(win.console, 'warn');

      const [failure, results] = await Promise.all([
        search(refused).then(
          () => undefined,
          (error: Error) => error,
        ),
        search(allowed),
      ]);

      expect(failure?.message).to.contain(CAS_INDEX).and.contain('403');
      expect(results).to.have.length(9);
      expect(warn.args.join('\n')).not.to.contain('incomplete');
      warn.restore();
    });
  });
});
