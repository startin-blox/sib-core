# Master's specs on beta

Last check before beta goes to master: master's own specs, run against this
branch's `src/`.

## How the run was made

`git worktree add ../master origin/master` gave master's files. Two throw-away
directories inside the checkout (removed afterwards, nothing of them is
committed) held:

- **beta run**: this branch's `src/`, `package.json`, `vite.config.ts`,
  `tsconfig.json`, `.babelrc`, `index.html` and `fake-image.svg`, with
  master's `cypress/`, `examples/`, `server.js` and `cypress.config.ts`. The
  only change to a master spec: `cypress/e2e/unit/CacheManager.cy.ts` imports
  `InMemoryCacheManager as CacheManager` from
  `../../../src/libs/store/cache/InMemory.ts` instead of
  `../../../src/libs/store/cache-manager.ts`.
- **master run**: master's `src/` with master's own files, built and run the
  same way.

Both used this branch's installed dependencies and `.factory/test.mjs` (a copy
of it that writes Cypress' JSON report instead of the terminal one, to read
the results), in four parallel shards, after `vite build`.

No file of `src/` and no spec of this branch was changed.

## Result

| run | specs | tests | failing |
| --- | --- | --- | --- |
| master's specs on this branch's `src/` | 51 | 311 | 30 |
| master's specs on master's `src/` | 51 | 311 | 18 |
| this branch's own specs | 70 | 572 | 0 |

The two runs of master's specs were made twice each: the failing tests and
their messages were identical both times. This branch's own specs were run
once, in the same four shards.

Master alone fails 18 tests here, where the CI of #38 counted 16. The two
extra ones are both specs of `solid-form-richeditor.cy.ts`: master loads the
TinyMCE stylesheets from `cdn.skypack.dev/tinymce`, which now serves TinyMCE
8.4.0 while the installed package is 6.8.6, so its toolbar is never built.
Whether they already failed in the CI of #38 cannot be checked from here; the
difference does not change any verdict below.

## Regressions

None. Every test that fails here and passes on master is the consequence of an
entry of [migration-from-2.0.md](migration-from-2.0.md); the entry for the
rich text editor was added by this branch.

## Fails on master too (17)

15 of them fail with exactly the message master gives. The two others also
fail on master, but for another reason; both reasons are intended.

| spec | test | why |
| --- | --- | --- |
| `cypress/e2e/e2e/next.cy.ts` | next-dcat uses the right id with nested components | `#list-2 > div` is never found, as on master |
| `cypress/e2e/e2e/search.cy.ts` | solid-form-search widget solid-form-search + submit-button (+dcat) | `#dcat-display3 > div > solid-display` is never found, as on master |
| `cypress/e2e/e2e/search.cy.ts` | solid-form-search widget solid-form-search + start-value & end-value (+dcat) | `#dcat-display4 > div` is never found, as on master |
| `cypress/e2e/e2e/search.cy.ts` | solid-form-search widget solid-form-search + search-[field] (+dcat) | `#dcat-display-search-field-1 > div` is never found, as on master |
| `cypress/e2e/e2e/solid-display.cy.ts` | solid-display required mixin (+dcat) | `#dcat-display-6 > div` is never found, as on master |
| `cypress/e2e/e2e/solid-display.cy.ts` | solid-display solid-set-div-label | `#dcat-solid-set-div-label > div` is never found, as on master |
| `cypress/e2e/e2e/solid-display.cy.ts` | solid-display should display content correctly from DCAT context | `#dcat-display-services h5` is never found, as on master |
| `cypress/e2e/e2e/solid-table.cy.ts` | solid-table display users (+dcat) | `#dcat-table-users` has no children, as on master |
| `cypress/e2e/e2e/solid-table.cy.ts` | solid-table select lines (+dcat) | `#dcat-table-users` has no `input[type="checkbox"][data-selection]`, as on master |
| `cypress/e2e/e2e/solid-table.cy.ts` | solid-table orders lines (+dcat) | no `solid-display-value[name="description"]`, as on master |
| `cypress/e2e/e2e/solid-table.cy.ts` | solid-table makes cells editable (+dcat) | no `table`, as on master |
| `cypress/e2e/e2e/solid-table.cy.ts` | solid-table grouped ordered tables (+dcat) | no `solid-group-default`, as on master |
| `cypress/e2e/e2e/widgets-form-multiple.cy.ts` | multiple widgets solid-form-multiple and value | found 1 element, expected 3, as on master |
| `cypress/e2e/e2e/widgets-form-multiple.cy.ts` | multiple widgets solid-form-multipleselect | `values` holds `["/examples/data/catalog/user-1-skills.jsonld"]`, as on master |
| `cypress/e2e/e2e/widgets-form-multiple.cy.ts` | multiple widgets solid-form-checkboxes | the `<input>` has no `checked` attribute, as on master |
| `cypress/e2e/unit/store.cy.ts` | store refreshResource | master: `expected 13 to equal 4`. Here: `expected {} to equal 4`, because `store.cache.length()` returns a promise — [the cache manager is asynchronous](migration-from-2.0.md#the-cache-manager-was-renamed-and-is-asynchronous) |
| `cypress/e2e/e2e/solid-form-richeditor.cy.ts` | solid-form-richeditor-spec editor mixin format | master: `button[title="Bold"]` is never found, no toolbar. Here: `Found '5', expected '4'`, because the toolbar is now rendered — [the rich text editor renders its toolbar](migration-from-2.0.md#the-rich-text-editor-renders-its-toolbar) |

## Intended (13)

| spec | test | why |
| --- | --- | --- |
| `cypress/e2e/unit/CacheManager.cy.ts` | CacheManager should store and retrieve a resource by ID and URL | `set()`, `getById()` and `getByUrl()` return promises — [the cache manager is asynchronous](migration-from-2.0.md#the-cache-manager-was-renamed-and-is-asynchronous) |
| `cypress/e2e/unit/CacheManager.cy.ts` | CacheManager should map URL to ID correctly | `getIdByUrl()` returns a promise — [the cache manager is asynchronous](migration-from-2.0.md#the-cache-manager-was-renamed-and-is-asynchronous) |
| `cypress/e2e/unit/CacheManager.cy.ts` | CacheManager should link URL with ID using linkUrlWithId() | `linkUrlWithId()` and `has()` return promises — [the cache manager is asynchronous](migration-from-2.0.md#the-cache-manager-was-renamed-and-is-asynchronous) |
| `cypress/e2e/unit/CacheManager.cy.ts` | CacheManager should delete resources correctly | `delete()` returns a promise — [the cache manager is asynchronous](migration-from-2.0.md#the-cache-manager-was-renamed-and-is-asynchronous) |
| `cypress/e2e/unit/CacheManager.cy.ts` | CacheManager should clear the cache | `clear()` and `length()` return promises — [the cache manager is asynchronous](migration-from-2.0.md#the-cache-manager-was-renamed-and-is-asynchronous) |
| `cypress/e2e/unit/store-loaded-twice.cy.ts` | store twice should get the same store data from index.ts and store.ts | `store` is no longer exported by `dist/store.js` or `dist/index.js` — [the `store` export was replaced](migration-from-2.0.md#the-store-export-was-replaced) |
| `cypress/e2e/unit/type-as-id.cy.ts` | Type as ID Handling should return string for type-as-id properties | `store.get()` returns a promise — [reading from the store is asynchronous](migration-from-2.0.md#reading-from-the-store-is-asynchronous) |
| `cypress/e2e/unit/type-as-id.cy.ts` | Type as ID Handling should handle multiple type-as-id properties | `store.get()` returns a promise — [reading from the store is asynchronous](migration-from-2.0.md#reading-from-the-store-is-asynchronous) |
| `cypress/e2e/unit/type-as-id.cy.ts` | Type as ID Handling should differentiate type-as-id from regular resources | `store.get()` returns a promise — [reading from the store is asynchronous](migration-from-2.0.md#reading-from-the-store-is-asynchronous) |
| `cypress/e2e/unit/store.cy.ts` | store replaces local data | `store.get()` returns a promise — [reading from the store is asynchronous](migration-from-2.0.md#reading-from-the-store-is-asynchronous) |
| `cypress/e2e/unit/store.cy.ts` | store fetches data and cache it | `cy.invoke('get', …)` yields a promise, which has no `getResourceData` — [reading from the store is asynchronous](migration-from-2.0.md#reading-from-the-store-is-asynchronous) |
| `cypress/e2e/unit/store.cy.ts` | store clears cache | `cy.invoke('get', …).should('not.exist')` sees the pending promise — [reading from the store is asynchronous](migration-from-2.0.md#reading-from-the-store-is-asynchronous) |
| `cypress/e2e/unit/store.cy.ts` | store refreshResource and localData | `store.get()` returns a promise — [reading from the store is asynchronous](migration-from-2.0.md#reading-from-the-store-is-asynchronous) |

## Fails on master only (1)

`cypress/e2e/e2e/solid-form-richeditor.cy.ts` — *solid-form-richeditor-spec
should update toolbar state when cursor is on formatted text* fails on master
(`button[title="Bold"]` is never found) and passes here, because the toolbar
is now rendered.
