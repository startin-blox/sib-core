import { searchInResources } from '../../../src/libs/filter.ts';
import { LdpStore } from '../../../src/libs/store/impl/ldp/LdpStore.ts';
import { CustomGetter } from '../../../src/libs/store/impl/ldp/custom-getter.ts';

const id = 'https://ldp.example/dataset';
const context = { ex: 'https://ldp.example/vocab#' };

const text = (language: string, value: string) => ({
  '@language': language,
  '@value': value,
});

/** What a store whose language is `language` reads from a list. */
function read(list: unknown[], language: string) {
  const getter = new CustomGetter(id, { '@id': id }, context, {}, '', {}, {}, {
    _getLanguage: () => language,
  } as any);
  return getter.getLiteralValue(list);
}

describe('a text in several languages', () => {
  const list = [text('de', 'Hallo'), text('en', 'Hello'), text('fr', 'Salut')];

  it('gives the text of the language of the store', () => {
    expect(read(list, 'fr')).to.equal('Salut');
    expect(read(list, 'de')).to.equal('Hallo');
  });

  it('gives the English text, else the first one', () => {
    expect(read(list, 'es')).to.equal('Hello');
    expect(read(list, '')).to.equal('Hello');
    expect(read([text('de', 'Hallo'), text('fr', 'Salut')], 'es')).to.equal(
      'Hallo',
    );
    expect(read([text('de', 'Hallo'), text('en-GB', 'Hello')], 'es')).to.equal(
      'Hello',
    );
  });

  it('matches a language with or without a region, whatever the case', () => {
    const regional = [text('en', 'Hello'), text('fr-FR', 'Salut')];
    expect(read(regional, 'fr')).to.equal('Salut');
    expect(read(regional, 'FR-fr')).to.equal('Salut');
    expect(read(list, 'fr-FR')).to.equal('Salut');
    expect(read(regional, 'fr-CA')).to.equal('Salut');
  });

  it('prefers the exact tag, then the one without region', () => {
    const variants = [
      text('fr-CA', 'Allo'),
      text('fr', 'Salut'),
      text('fr-FR', 'Bonjour'),
    ];
    expect(read(variants, 'fr-FR')).to.equal('Bonjour');
    expect(read(variants, 'fr')).to.equal('Salut');
    expect(read(variants, 'fr-BE')).to.equal('Salut');
  });

  it('gives a list of the texts of the chosen language', () => {
    const several = [
      text('en', 'Hello'),
      text('fr', 'Salut'),
      text('fr', 'Bonjour'),
      text('en', 'Hi'),
    ];
    expect(read(several, 'fr')).to.deep.equal(['Salut', 'Bonjour']);
    expect(read(several, 'es')).to.deep.equal(['Hello', 'Hi']);
  });

  it('keeps the other lists as they are', () => {
    const others = [
      [{ '@id': 'https://ldp.example/a' }, { '@id': 'https://ldp.example/b' }],
      ['Hello', 'Salut'],
      [text('en', 'Hello'), 'Salut'],
      [text('en', 'Hello'), { '@id': 'https://ldp.example/a' }],
      [text('en', 'Hello'), { '@value': 'Salut' }],
    ];
    for (const other of others) expect(read(other, 'en')).to.equal(other);
  });

  it('is read in the language chosen with selectLanguage', () => {
    cy.wrap(null).then(async () => {
      const store = new LdpStore({
        fetchMethod: () => Promise.reject(new Error('not expected')),
      });
      const previous = localStorage.getItem('language');
      try {
        store.selectLanguage('fr');
        const resource: any = await store.getData(id, context, '', {
          '@context': context,
          '@id': id,
          'ex:title': [text('en', 'Hello'), text('fr-FR', 'Salut')],
        });
        expect(await resource['ex:title']).to.equal('Salut');

        store.selectLanguage('en');
        expect(await resource['ex:title']).to.equal('Hello');
      } finally {
        if (previous === null) localStorage.removeItem('language');
        else localStorage.setItem('language', previous);
      }
    });
  });

  it('is read from a @language container', () => {
    cy.wrap(null).then(async () => {
      const store = new LdpStore({
        fetchMethod: () => Promise.reject(new Error('not expected')),
      });
      const previous = localStorage.getItem('language');
      try {
        store.selectLanguage('fr');
        const resource: any = await store.getData(id, context, '', {
          '@context': {
            ...context,
            title: { '@id': 'ex:title', '@container': '@language' },
          },
          '@id': id,
          title: { en: 'Hello', fr: ['Salut', 'Bonjour'] },
        });
        expect(await resource['ex:title']).to.have.members([
          'Salut',
          'Bonjour',
        ]);

        store.selectLanguage('en');
        expect(await resource['ex:title']).to.equal('Hello');
      } finally {
        if (previous === null) localStorage.removeItem('language');
        else localStorage.setItem('language', previous);
      }
    });
  });
});

describe('a search on several fields', () => {
  it('finds a text in a list of texts', () => {
    cy.wrap(null).then(async () => {
      const searchForm = document.createElement('div');
      searchForm.setAttribute('search-any', 'title, description');
      const resources = [
        { title: ['Salut', 'Bonjour'], description: 'A greeting' },
        { title: 'Other', description: 'Nothing' },
      ];

      const matches = await searchInResources(
        resources,
        { any: { type: 'string', value: 'Bonjour', list: false } },
        '',
        searchForm,
      );

      expect(matches).to.deep.equal([true, false]);
    });
  });
});
