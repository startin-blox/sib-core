# Migrating from 2.0

These are the intended breaking changes to the store API.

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
