# Directory example: the members and their service offerings

The data of the first generated application: a directory of members, of the organisations they belong to and of the service offerings of these organisations. It comes with a local server which answers as the real ones do, without a network.

- [generate.mjs](./generate.mjs) writes the data in JSON-LD to `data/`, which is not committed. A fixed seed gives the same files on each run, and the ids are relative to the origin which serves them.
- [server.mjs](./server.mjs) builds the same documents and serves them on a local port: the LDP containers of the members and of the organisations, the DCAT catalogue of the offerings, and the answers of a dataspace connector to a request for its catalogue.

## Run

The store for Node is `dist/node/store.js`, which `npm run build` produces.

```shell
npm run build
node examples/directory-data/generate.mjs
node examples/directory-data/server.mjs
```

The specs of the data and of the server need the build too:

```shell
npm run test:node
```

## Options

| Script | Option | Default | Meaning |
| --- | --- | --- | --- |
| `generate.mjs` | `--organisations=` | `200` | number of organisations |
| | `--members=` | `2000` | number of members |
| | `--offerings=` | `5000` | number of service offerings |
| | `--seed=` | `20250112` | seed of the random values |
| | `--out=` | `examples/directory-data/data` | directory to write the files in |
| `server.mjs` | `--organisations=`, `--members=`, `--offerings=`, `--seed=` | as above | the data to serve |
| | `--port=` | `0` | port to listen on, `0` for any free port |
| | `--fail=` | | source which answers `500`: `members`, `organisations`, `catalogue` or `connector` |
| | `--slow=` | | source which waits before answering, one of the same four |
| | `--delay=` | `2000` | milliseconds the slow source waits |

Another size, and a source which fails:

```shell
node examples/directory-data/generate.mjs --organisations=20 --members=200 --offerings=500
node examples/directory-data/server.mjs --port=3000 --fail=connector
```

## What is served

| Request | Answer |
| --- | --- |
| `GET /members/` | the LDP container of the members |
| `GET /members/12/` | a member |
| `GET /organisations/` | the LDP container of the organisations |
| `GET /organisations/12/` | an organisation |
| `GET /catalogue` | the DCAT catalogue of the offerings |
| `POST /management/v3/catalog/request` | the catalogue of the dataspace connector: the offerings of the dataspace, in the shape of the specs of `DataspaceConnectorStore` |

The server needs no dependency: it is `node:http`. It answers `application/ld+json`, or `application/json` for the connector, and allows any origin, so that a page served elsewhere can read it. The connector checks no API key, which the store requires anyway: the specs give it a placeholder.

## The data

- **Members** have a name, a city, skills, an organisation and a short text. **Organisations** have a name, a city and a sector. **Offerings** have a title, a description, a category, keywords, a date and a provider, which is one of the organisations.
- A quarter of the offerings is only available through the dataspace connector: they are in its catalogue and not in the DCAT one. An offering of the connector keeps the DCAT terms of the catalogue ones (`dcterms:title`, `dcterms:description`, `dcterms:issued`, `dcterms:publisher`, `dcat:keyword`), so that the same page reads both; its category is in `properties`, where a connector keeps what is not a DCAT term.
- Values are spread unevenly, as in real life: some organisations have many members, some skills and categories are common and others rare. Some optional values are missing, some texts are long, and names, cities and skills have accents.
- Every person and every organisation is invented. Addresses are on `example.org` and there is no photo.

## Read it through the store

```js
import { sibStore } from '@startinblox/core/store';

const container = await sibStore.getData('http://127.0.0.1:3000/members/');
const members = await container['listPredicate'];
const organisation = await members[0]['organisation'];
console.log(await organisation['foaf:name']);
```

The offerings of the dataspace are read with the store of a dataspace connector, which lists its catalogue with `getCatalog()`.
