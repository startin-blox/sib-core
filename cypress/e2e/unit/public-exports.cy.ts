/**
 * Lists the public exports of the three package entry points, so that adding,
 * removing or renaming one of them fails a test.
 *
 * They are read from `dist/`, which is what `package.json` exposes:
 * `@startinblox/core` (src/index.ts), `@startinblox/core/store` (src/store.ts)
 * and `@startinblox/core/helpers` (src/libs/helpers.ts).
 *
 * Type-only exports are not part of these lists: they do not exist at runtime.
 */

const INDEX_EXPORTS = [
  'AttributeMixins',
  'AuthFetchResolver',
  'BaseWidgetMixin',
  'CallbackMixins',
  'CounterMixin',
  'DEFAULT_AUTH_SELECTORS',
  'DspCatalogDisplay',
  'EdcAssetsDisplay',
  'FederationMixin',
  'FilterMixin',
  'GrouperMixin',
  'Helpers',
  'HighlighterMixin',
  'ListMixin',
  'NextMixin',
  'PaginateMixin',
  'RequiredMixin',
  'Sib',
  'SolidAcChecker',
  'SolidDelete',
  'SolidDisplay',
  'SolidForm',
  'SolidFormSearch',
  'SolidLang',
  'SolidMemberAdd',
  'SolidMemberDelete',
  'SolidMembership',
  'SolidTable',
  'SolidTemplateElement',
  'SolidWidget',
  'SorterMixin',
  'StoreMixin',
  'StoreService',
  'StoreType',
  'TemplateAdditionMixins',
  'Templates',
  'TemplatesDependenciesMixins',
  'TranslationMixin',
  'ValidationMixin',
  'WidgetMixin',
  'baseContext',
  'bindResource',
  'html',
  'ifDefined',
  'newWidgetFactory',
  'render',
  'unsafeHTML',
  'until',
  'widgetFactory',
];

const STORE_EXPORTS = [
  'IndexedDBCacheManager',
  'SEMANTIZER',
  'StoreService',
  'StoreType',
  'baseContext',
  'bindResource',
  'hasQueryIndex',
  'hasQueryIndexConjunction',
  'hasSetLocalData',
  'sibStore',
];

const HELPERS_EXPORTS = [
  'AsyncIterableBuilder',
  'asyncQuerySelector',
  'asyncQuerySelectorAll',
  'compare',
  'default',
  'defineComponent',
  'doesResourceContainList',
  'domIsReady',
  'evalTemplateString',
  'findClosingBracketMatchIndex',
  'fuzzyCompare',
  'generalComparator',
  'getRawContext',
  'importCSS',
  'importInlineCSS',
  'importJS',
  'isUrlOrRelativePath',
  'loadScript',
  'mergeContexts',
  'normalizeContext',
  'parseFieldsString',
  'setDeepProperty',
  'stringToDom',
  'transformArrayToContainer',
  'uniqID',
];

describe('public exports', () => {
  beforeEach(() => {
    cy.visit('/examples/e2e/public-exports.html');
  });

  it('src/index.ts exports exactly the listed names', () => {
    cy.window()
      .its('publicExports.index')
      .then((index: object) => {
        expect(Object.keys(index).sort()).to.deep.equal(
          [...INDEX_EXPORTS].sort(),
        );
      });
  });

  it('src/store.ts exports exactly the listed names', () => {
    cy.window()
      .its('publicExports.store')
      .then((store: object) => {
        expect(Object.keys(store).sort()).to.deep.equal(
          [...STORE_EXPORTS].sort(),
        );
      });
  });

  it('src/libs/helpers.ts exports exactly the listed names', () => {
    cy.window()
      .its('publicExports.helpers')
      .then((helpers: object) => {
        expect(Object.keys(helpers).sort()).to.deep.equal(
          [...HELPERS_EXPORTS].sort(),
        );
      });
  });

  it('does not export the 2.0 `store` binding anymore', () => {
    cy.window()
      .its('publicExports')
      .then((publicExports: { index: object; store: object }) => {
        expect(publicExports.index).to.not.have.property('store');
        expect(publicExports.store).to.not.have.property('store');
      });
  });
});
