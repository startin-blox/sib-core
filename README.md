# Startin'blox

Startin'blox is a framework for applications which read and write linked data (JSON-LD) served by LDP servers and DCAT catalogues. It has two parts:

- **the store**, which loads, caches and updates that data, and which works without our components;
- **the web components**, which display and edit it in HTML.

**If you are looking to use the framework, please refer to [the general documentation](https://docs.startinblox.com).**

## The store

The store is on npm as `@startinblox/store`, since version 0.1.0.

### Install

```shell
npm install @startinblox/store
```

### First example

Read a list, read a property of its items, save a change:

```js
import { sibStore } from '@startinblox/store';

const users = await sibStore.getData('https://example.org/users/');

for (const user of await users['ldp:contains']) {
  console.log(user['@id'], await user.name);
}

await sibStore.patch({ name: 'Ada Lovelace' }, 'https://example.org/users/1/');
```

### What the store does

- **Nested data on demand**: a resource which a list only references is fetched when one of its properties is read — [data retrieval](./docs/store.md#data-retrieval)
- **Caching**: resources are kept in memory, or in IndexedDB with `IndexedDBCacheManager` so that they survive a reload — [persistent cache](./docs/store.md#persistent-cache-indexeddbcachemanager)
- **Search**: `queryIndex` and `queryIndexConjunction` search SHACL indexes instead of loading everything — [indexing-based search](./docs/indexing-based-search.md)
- **Servers**: LDP servers, DCAT federated catalogues and Eclipse Dataspace Connectors, chosen with `StoreType` — [store types](./docs/store.md#storetype)
- **Login**: requests are authenticated when the page has a `<sib-auth-oidc>` or `<sib-auth>` element which exposes `getFetch()` — [authentication](./docs/store.md#authentication-with-authfetchresolver)

### Documentation

- **[Store API Documentation](./docs/store.md)** - Comprehensive guide to the StartinBlox Store API, including data retrieval, manipulation, and advanced querying capabilities.

### Limits

- It is a `0.x` version: the API may change.
- It runs in browsers only for now.
- The `@startinblox/store` package has no TypeScript types yet.

## Which package to use

| You need | Package |
| --- | --- |
| The store alone | `@startinblox/store` |
| The web components, which use the store | `@startinblox/core` |

Never load both in the same page: the components bring their own copy of the store. To use the store next to them, import that copy:

```javascript
import { sibStore, StoreService, StoreType } from '@startinblox/core/store';
```

When loaded via a `<script>` tag, the store is also accessible via the `window.sib.store` namespace (e.g., `window.sib.store.ldp`, `window.sib.store.service`). See the [Store API Documentation](./docs/store.md) for details.

**On npm, `@startinblox/core` is version 2.0.6.** It has no `@startinblox/core/store` entry: use `import { store } from '@startinblox/core/dist/store.js'` instead. Its store API is also older than the one described here: [Migrating from 2.0 to 3.0](./docs/migration-from-2.0.md) lists what changed.

## Web components

`@startinblox/core` registers the components as soon as it is imported:

```html
<script type="module">
  import '@startinblox/core';
</script>

<solid-display data-src="https://example.org/users/" fields="name"></solid-display>
<solid-form data-src="https://example.org/users/1/" fields="name"></solid-form>
```

The Mixin API, the core architecture and the Widgets API are documented in [docs/component-api.md](./docs/component-api.md). The [catalogue of the components](./docs/components.md) lists their attributes, events and widgets.

## Contributing

> Before you begin, please review [our contribution guidelines](https://github.com/startin-blox/sib-core/blob/master/CONTRIBUTING.md):)

This documentation is intended for developers who wish to contribute to the core of the framework.

### Installation

To start developing in `sib-core`, you need:
```shell
# 1. Install the dependencies
npm install

# 2. Build the framework
npm run build

# 3. Build and watch together
npm run dev
```

You can now see examples at [http://127.0.0.1:3000](http://127.0.0.1:3000/).

### Adding new features

To develop new features for `sib-core`, you can add an HTML example file in `/examples` directory and link it in `/index.html`.
Don't forget to import the framework:

```html
<script type="module" src="../src/index.ts"></script>
```
You can now write HTML using `sib-core` and test it in your browser.

### Testing

You can test the API by running:
```shell
npm run test
```

Or alternatively, you can select the tests you would like to run by using the Cypress UI:
```shell
npm run cypress:open
```
