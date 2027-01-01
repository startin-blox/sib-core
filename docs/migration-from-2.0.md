# Migrating from 2.0 to 3.0

Version 3.0 changes the store API in ways that break existing applications. This
guide lists the intended changes, with what to do for each. Most applications
only need the first three sections: the `store` export, and the `await` that
reading from the store and from containers now needs.

## The `store` export was replaced

`store` is no longer exported. The main entry point exposes `StoreService`, and
`@startinblox/core/store` also exposes `sibStore`.
`window.sibStore` still references the default store.

Before:

```js
import { store } from '@startinblox/core';
```

After:

```js
import { StoreService } from '@startinblox/core';
const store = StoreService.getInstance();

// or, with the store entry point only
import { sibStore } from '@startinblox/core/store';
```

## Reading from the store is asynchronous

`store.get()`, `store.clearCache()` and `store.getNestedResources()` now return
promises. Without `await`, `store.get()` gives you a pending promise, which is
always truthy and has none of the resource's properties.

Before:

```js
const user = store.get('/users/1/');
const name = await user.name;
store.clearCache('/users/1/');
```

After:

```js
const user = await store.get('/users/1/');
const name = await user.name;
await store.clearCache('/users/1/');
```

## Container content is asynchronous

`resource['ldp:contains']`, `resource.listPredicate` and the methods
`getContainerList()`, `getLdpContains()` and `clearCache()` on a resource now
return promises.

Before:

```js
for (const child of container['ldp:contains']) {
  console.log(child['@id']);
}
```

After:

```js
for (const child of await container['ldp:contains']) {
  console.log(child['@id']);
}
```

## The cache manager was renamed and is asynchronous

`CacheManager` is now `InMemoryCacheManager`, one implementation of
`CacheManagerInterface`. Every method of the interface returns a promise. This
applies to `store.cache` too.

Before:

```js
const cache = new CacheManager();
cache.set(url, resource);
const found = cache.get(url);
const size = store.cache.length();
```

After:

```js
const cache = new InMemoryCacheManager();
await cache.set(url, resource);
const found = await cache.get(url);
const size = await store.cache.length();
```

## Package entry points

`package.json` now declares an `exports` map; 2.0 had none. The sections below
compare the `master` branch (2.0) with this branch.

| specifier | file | source |
| --- | --- | --- |
| `@startinblox/core` | `dist/index.js` | `src/index.ts` |
| `@startinblox/core/store` | `dist/store.js` | `src/store.ts` |
| `@startinblox/core/helpers` | `dist/helpers.js` | `src/libs/helpers.ts` |
| `@startinblox/core/prompt-search` | `dist/prompt-search.js` | `src/prompt-search.ts` |

Effect: `@startinblox/core/store` and `@startinblox/core/helpers` now resolve.
The `./dist/*` export keeps deep imports such as
`@startinblox/core/dist/store.js` or
`@startinblox/core/dist/libs/store/store.js` working, and
`@startinblox/core/package.json` is exposed too. `@startinblox/core/store` is
the recommended path for the store.

## Exports of `src/index.ts`

| | exports |
| --- | --- |
| Removed | `store` |
| Added | `StoreService`, `StoreType`, `AuthFetchResolver`, `DEFAULT_AUTH_SELECTORS`, `DspCatalogDisplay`, `EdcAssetsDisplay` |

The other exports are unchanged: the `solid-*` components, the mixins,
`AttributeMixins`, `CallbackMixins`, `TemplateAdditionMixins`,
`TemplatesDependenciesMixins`, `Templates`, `Sib`, `SolidTemplateElement`,
`widgetFactory`, `newWidgetFactory`, `BaseWidgetMixin`, `Helpers`,
`baseContext`, `html`, `render`, `ifDefined`, `until`, `unsafeHTML`.

Effect: `import { store } from '@startinblox/core'` gives `undefined`, so the
first call on it throws `TypeError: Cannot read properties of undefined`. Use
`StoreService.getInstance()` instead, as described above.

## Exports of `src/store.ts`

2.0 exported `baseContext` and `store`. The entry point now exports
`baseContext`, `sibStore`, `StoreService`, `StoreType`, `SEMANTIZER`,
`hasQueryIndex`, `hasQueryIndexConjunction` and `hasSetLocalData`. It also
exports the types `ConjunctionQueryOptions`, `Container`, `GetDataArgs`,
`IStore`, `LimitedResource`, `Resource`, `StoreConfig` and `StoreInstance`,
which are compile-time only.

Effect: `import { store } from '@startinblox/core/store'` gives `undefined`;
use `sibStore`. The `Resource` type moved from `src/mixins/interfaces.ts`
(commented out there) to `src/libs/store/shared/types.ts`, so an import of the
old path no longer type-checks.

`baseContext` changed:

| term | 2.0 | now |
| --- | --- | --- |
| `dcat` | `https://www.w3.org/ns/dcat3.jsonld#` | `http://www.w3.org/ns/dcat#` |
| `tems` | – | `https://cdn.startinblox.com/owl/tems.jsonld#` |

Effect: a predicate expanded from a `dcat:` term carries another IRI, so
resources, requests and filter queries that matched the dcat3 IRI now match the
dcat one.

## Exports of `src/libs/helpers.ts`

Unchanged: `AsyncIterableBuilder`, `asyncQuerySelector`,
`asyncQuerySelectorAll`, `compare`, `default`, `defineComponent`,
`doesResourceContainList`, `domIsReady`, `evalTemplateString`,
`findClosingBracketMatchIndex`, `fuzzyCompare`, `generalComparator`,
`getRawContext`, `importCSS`, `importInlineCSS`, `importJS`,
`isUrlOrRelativePath`, `loadScript`, `mergeContexts`, `normalizeContext`,
`parseFieldsString`, `setDeepProperty`, `stringToDom`,
`transformArrayToContainer`, `uniqID`.

`src/helpers.ts` is new and re-exports them with `export *`, so it does not
carry the default export. It is not a build entry: `@startinblox/core/helpers`
is `dist/helpers.js`, built from `src/libs/helpers.ts`, default export
included.

Effect: none.

## Tags and attributes of the custom elements

No tag was removed or renamed, and no observed attribute was removed. Two tags
are new; they are registered as soon as `@startinblox/core` is imported:

| tag | observed attributes |
| --- | --- |
| `dsp-catalog-display` | `api-gateway`, `api-key`, `consumer-connector`, `default-widget`, `fields`, `providers`, `show-provider-filter`, `show-stats` |
| `edc-assets-display` | `api-key`, `connector-uri`, `default-widget`, `fields` |

Attributes added to the tags that already existed:

| attribute | tags |
| --- | --- |
| `store` | `solid-ac-checker`, `solid-delete`, `solid-display`, `solid-form`, `solid-form-search`, `solid-lang`, `solid-member-add`, `solid-member-delete`, `solid-membership`, `solid-table` |
| `data-rdf-type`, `data-src-index`, `data-src-profile` | `solid-display`, `solid-table` |

`store` is also observed by the widget tags built with the `editable`,
`multiple`, `multipleselect` and `range` template dependencies, and by the
widget that `solid-widget` registers, because they compose `store-mixin`.
`filtered-on` accepts a third value, `index`; its default is still `client`.

Effect: existing markup keeps working, since the new attributes were inert in
2.0. `store` is read now, though: an element with `store="name"` uses the store
registered under that name by `StoreService` (an unknown name logs a warning
and falls back to the default store), and `solid-display` passes it on to the
children it renders. An application that used a `store` attribute for its own
purpose must rename it.

`traversal-search-mixin` is new in `src/mixins`, but no element uses it and it
is not exported: it changes nothing for an application.

## `window.sibStore` and other globals

| global | 2.0 | now |
| --- | --- | --- |
| `window.sibStore` | default store, assigned at import when absent | same instance, owned by `StoreService` |
| `window.sib.store` | – | `{ ldp, service, type, hasQueryIndex, hasSetLocalData, hasQueryIndexConjunction }` |
| `SEMANTIZER`, `SEMANTIZER_INDEX_LOADER`, `SEMANTIZER_QUAD_STREAM_LOADER` | – | defined on `globalThis` |
| `window.process`, `window.global` | – | shims, added when absent |
| `sib-core:loaded` (window event) | – | dispatched when an LDP store is created, with the store in `event.detail.store` |
| `window.fetchTranslationPromise`, `window.cachePropsSearchFilter` | defined | unchanged |

Effects:

- An instance an application assigned to `window.sibStore` before importing
  the package is still reused. `StoreService` owns the default store now:
  `StoreService.init()` and `StoreService.addStore('default', …)` change the
  store the components use without touching `window.sibStore`, so an
  application that reconfigures the default store and then reads
  `window.sibStore` gets the store created at import time. Read it with
  `StoreService.getInstance()` or `StoreService.getStore(name)` instead.
- `window.sib.store.ldp` is the default store, `window.sib.store.service` is
  `StoreService`, `window.sib.store.type` is `StoreType` and the three other
  members are the type guards exported by `@startinblox/core/store`.
- The `SEMANTIZER*` globals are defined only when absent, and they are not
  writable: an application that assigns `SEMANTIZER = …` after loading the
  package throws a `TypeError` in strict mode (ES modules).
- `src/libs/polyfills.ts` (`Array.prototype.flat`,
  `Element.prototype.toggleAttribute`) is no longer imported by the entry
  points. An application that relied on the package for these two polyfills
  must load its own.

## Other store methods that became asynchronous

`store.cacheResource()` and `store.subscribeChildren()` return promises too,
like `store.get()`, `store.clearCache()` and `store.getNestedResources()`.

On a resource, `getList()`, `getListAndCacheIt()`, `getDcatDataset()`,
`getLdpContains()`, `getContainerList()` and `clearCache()` return promises.

Effect: application code calling them must `await` the result. Without `await`,
`getContainerList()` yields a pending promise instead of the array (or `null`),
which is truthy and has neither `length` nor `map`.

## Members of the store that were removed or changed

| member | 2.0 | now | effect |
| --- | --- | --- | --- |
| `store.getSession()` | promise of the session | unchanged on the LDP store | none |
| `store.session` | promise read from `<sib-auth>`, found when the store is created | promise read from `<sib-auth-oidc>` or `<sib-auth>`, found on each access | none; the element may now be added or defined after the store is created |
| `store.fetch` | promise of a fetch function, used for authenticated requests only | fetch function `(input, init) => Promise<Response>`, used for every request | `await store.fetch` gives the function, not a response: call `await store.fetch(url, init)`. Requests go through the fetch of the auth element as soon as one is in the DOM |
| `store.cache` | `CacheManager`, synchronous | `CacheManagerInterface`, asynchronous | see "The cache manager was renamed and is asynchronous" |
| `StoreOptions.fetchMethod` | `Promise<any>` | fetch function | a store built with a promise throws `TypeError: … .bind is not a function` |
| `store.queryIndex()`, `store.queryIndexConjunction()` | – | `Promise<any[]>` | additive |
| `getData()`, `_fetch()`, `_updateResource()` | – | trailing `bypassLoadingList` argument | additive |

## The rich text editor renders its toolbar

The editor mixin loaded the TinyMCE stylesheets from the unversioned
`cdn.skypack.dev/tinymce` URLs and let TinyMCE fetch a skin of its own. The
stylesheets now come from the installed `tinymce` package, inlined, and
TinyMCE is configured with `skin: false`.

Effect: the toolbar is built, so the editor container
(`solid-form-editor > div > div`) has five children instead of four, the extra
one being the hidden `tox-view-wrap` TinyMCE fills next to the editor. A
selector that counts or indexes the children of that container must adapt. An
application that loaded the TinyMCE stylesheets itself no longer needs to.

## The experimental AI search was removed

`src/libs/natural-language-search.ts` and the three files of `src/libs/configs/`
were an experiment: nothing in `src/` imported them, and only the pages of
`examples/ai/` used them. They are removed, with the pages that used them and
their README:

| removed |
| --- |
| `src/libs/natural-language-search.ts` |
| `src/libs/configs/3d-models-field-mappings.ts` |
| `src/libs/configs/documents-field-mappings.ts` |
| `src/libs/configs/ner-model-config.ts` |
| `examples/ai/custom-domain-example.html` |
| `examples/ai/solid-search-prompt-filter-integration.html` |
| `examples/ai/solid-search-prompt-integration.html` |
| `examples/ai/test-castle-search.html` |
| `examples/ai/test-title-transformation.html` |
| `examples/ai/README-natural-language-search.md` |

Effect: an application that imported `naturalLanguageSearch`, `search`,
`extractSearchParams`, `THREE_D_MODELS_CONFIG`, `DOCUMENTS_CONFIG`,
`NER_MODEL_CONFIG` or `getModelConfig` from these paths must drop those imports;
they resolve to nothing now. The experiment also loaded a model from a CDN at
import time and pointed its indexes to `http://localhost:5173`, so nothing of
it can run in an application as it was written.

`@startinblox/core/prompt-search` replaces it: it takes a store, the index
address, RDF type, property and exactness of each field, and an `extract`
function that returns the fields of a prompt; it holds no address and no model.
[Prompt search](./prompt-search.md) describes it. The module is built in
`dist/prompt-search.js` only: `dist/index.js` and `dist/store.js` do not
contain it.

`examples/ai/direct-store-query-example.html`, which uses only the store, is
kept, with `examples/ai/README-store-query-integration.md`.
