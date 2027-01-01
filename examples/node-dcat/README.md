# Node example: a large DCAT catalogue

The baseline of the performance work on the store: how long it takes in Node to load a DCAT catalogue of 10,000 datasets, to read nested properties and to filter it, and how much memory it takes.

- [generate.mjs](./generate.mjs) writes the catalogue in JSON-LD to `catalogue.jsonld`, which is not committed. Each dataset has a publisher, one to three distributions and two to five keywords. A fixed seed gives the same file on each run, and the ids are relative to the origin which serves it.
- [benchmark.mjs](./benchmark.mjs) serves that file on a local port, loads it with `sibStore` from `@startinblox/core/store`, then reads and filters it.

## Run

The store for Node is `dist/node/store.js`, which `npm run build` produces.

```shell
npm run build
npm run example:node-dcat
```

`npm run example:node-dcat` runs both scripts, in less than a minute.

## Options

| Script | Option | Default | Meaning |
| --- | --- | --- | --- |
| `generate.mjs` | `--datasets=` | `10000` | number of datasets |
| | `--seed=` | `20240118` | seed of the random values |
| | `--out=` | `examples/node-dcat/catalogue.jsonld` | file to write |
| `benchmark.mjs` | `--file=` | `examples/node-dcat/catalogue.jsonld` | file to serve |
| | `--runs=` | `5` | runs whose median is reported |
| | `--json` | | print the JSON report alone |

Another size, with the two scripts:

```shell
node examples/node-dcat/generate.mjs --datasets=1000
node examples/node-dcat/benchmark.mjs
```

## What is measured

- **load**: `sibStore.getData(url)`, which fetches the catalogue, parses it and caches its graph.
- **queries**: the list of the datasets, the nested properties of each one, then four filters. Their total is the query time; each one is also reported.
- **peak memory**: the maximum resident set size of the process, in MB.

Each run is made in a process of its own, which serves the catalogue, loads it in an empty store and runs the queries. The report is printed as text, then as JSON.

The results of the queries are compared with what the JSON of the file holds, read without the store: a run which reads other data fails.

The publisher of a dataset is read with the dot notation, `dct:publisher.foaf:name`. A property which holds several resources, such as `dcat:distribution`, reads as the references of these resources: the benchmark gets each of them with `sibStore.getData(reference['@id'])`.

## Profile

```shell
node --cpu-prof --cpu-prof-dir=/tmp/node-dcat examples/node-dcat/benchmark.mjs --once
```

`--once` makes a single run in the current process, which is the one the profiler sees.
