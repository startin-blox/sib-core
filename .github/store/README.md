# @startinblox/store

The data store of [Startin'blox](https://startinblox.com), without its web components. It loads linked data (JSON-LD) from LDP servers and catalogues, caches it, and sends changes back.

This is a `0.x` version: its API may change. It runs in browsers and in Node 22 or later, and installs without other packages.

```sh
npm install @startinblox/store
```

```js
import { sibStore } from '@startinblox/store';

const users = await sibStore.getData('https://example.org/users/');
for (const user of (await users['ldp:contains']) ?? []) {
  console.log(user['@id'], await user.name);
}

await sibStore.patch({ name: 'Ada' }, 'https://example.org/users/1/');
```

- In a browser, requests are authenticated when the page has a `<sib-auth>` or `<sib-auth-oidc>` element.
- Do not load this package and `@startinblox/core` in the same page: import the store from `@startinblox/core` there. With 2.0.6, the version on npm: `import { store } from '@startinblox/core/dist/store.js'`.
- [Documentation](https://github.com/startin-blox/sib-core/blob/master/docs/store.md). Replace `@startinblox/core/store` with `@startinblox/store` in its examples.
