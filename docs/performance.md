# Performance: would Rust or WebAssembly help?

Study of issue #23, made on commit `08c246cf`.

## Recommendation

**Do not use Oxigraph, at any data size, with the store as it is today.**

- For loading JSON-LD, the largest cost on large data is a quadratic duplicate check in `jsonld.flatten`, which can be fixed in JavaScript. Without that check, flatten takes 0.65 s instead of 3.3 s.
- RDF does not keep what the store needs: the order of `ldp:contains`, and empty arrays (an emptied container would keep its old members in the cache, see #20).
- Copying the result back to JavaScript takes about as long as parsing it, or longer.
- Oxigraph adds 1.04 MB (brotli), more than the whole `index.js` (0.65 MB).
- Oxigraph is much faster than Comunica on SPARQL, but **no SPARQL query runs in the package today**: nothing imports `SparqlQueryEngineComunica`.

Reconsider it only if SPARQL queries over joins come back. Then load it lazily, for that feature alone.

Do these first, in JavaScript (not done here, none is a small change):

1. Load TinyMCE only when an editor is displayed: it is 63 % of `index.js`.
2. Replace or patch the duplicate check of `jsonld.flatten` with a `Set`, upstream if possible.
3. Minify the build: `index.js` would go from 872 kB to about 609 kB gzipped (esbuild on the built file). Vite's `minify` option alone does not remove whitespace from an ES library.
4. Preload the chunks of `index.js`, which are only requested once it is parsed.
5. Remove `SparqlQueryEngineComunica` and the Comunica dependency, or wire them in.

## Environment and method

4 vCPU (AMD EPYC 7763), 15 GB, Node 24.24.0, Electron of Cypress 14.5.4, jsonld 8.3.3, Comunica 5.0.3, n3 1.26.0, Oxigraph 0.5.14. All servers are local: **network times are not those of a real network**.

The scripts were throwaway, outside `src/`, and are not committed. Oxigraph was installed in a temporary directory, not in the package.

| Measure | How |
| --- | --- |
| DCAT totals | `npm run build && npm run example:node-dcat` (10,000 datasets, median of 5 processes) |
| DCAT stages | timers around `fetch`, `Response.json`, `jsonld.flatten` and `jsonld.compact`; the rest of `getData` is proxies, cache and merge; median of 5 |
| CPU by category | `node --cpu-prof` ([README](../examples/node-dcat/README.md#profile)), and the DevTools `Profiler` domain in Electron, mapped with a `vite build --sourcemap`; a sample goes to the innermost frame of a category |
| `solid-display.html` | a copy which loads `dist/index.js` (not the Vite dev server), served by `server.js`, browser cache cleared, 5 runs; "done" is the last DOM mutation |
| Bundle content | `renderedLength` of each module in a Vite `generateBundle` hook |
| Sizes | `gzip -9`, brotli with the Node default (maximum) quality |
| Oxigraph and Comunica | median of 3 runs (parsing) or 5 (queries and start-up) |

## The DCAT example

The catalogue is 6.72 MB of JSON-LD (500 kB gzipped), 30,117 nodes after flattening.

| Stage of the load, in Node | Before the fixes (s) | After (s) |
| --- | ---: | ---: |
| Network (local) | 0.06 | 0.06 |
| `JSON.parse` | 0.05 | 0.05 |
| JSON-LD `flatten` | 3.6 | 3.7 |
| JSON-LD `compact` | 2.7 | 1.3 |
| Proxies, caching, merge | 0.5 | 0.5 |
| **Total** | **6.9** | **5.6** |
| Rendering | none | none |

Importing the store takes 0.14 s more. On a real 10 Mbit/s link, the transfer would take about 5.4 s uncompressed and 0.4 s gzipped (computed, not measured).

CPU profile of a whole run (load and queries, before the fixes, 8.5 s): JSON-LD 66 %, other JavaScript 8 %, proxies 9 %, garbage collection 8 %, cache and store 7 %.

`flatten` grows faster than the data, because `jsonld` compares each new value of a property with all the previous ones:

| Datasets | 1,000 | 2,500 | 5,000 | 10,000 |
| --- | ---: | ---: | ---: | ---: |
| `flatten` (ms) | 147 | 379 | 972 | 3,324 |

## Loading `examples/solid-display.html`

Eight `solid-display`, 8.5 kB of data, 195 elements.

| Moment (ms since navigation, one warm run) | |
| --- | ---: |
| `index.js` received | 316 |
| its three static chunks received | 455 |
| five data files requested and received | 512–544 |
| `custom-getter` chunk | 560–568 |
| three nested profiles | 624–650 |
| done | 642 |

Median time to done of 5 runs: 688 ms before the fixes, 642 ms after. This is within the variation between runs (625 to 850 ms): **the fixes do not change this page in a measurable way**. The network here goes through the Cypress proxy.

| CPU while loading (one median per category, after the fixes) | ms |
| --- | ---: |
| Native browser work (parsing, compiling, painting...) | 196 |
| Other JavaScript (module evaluation, run time) | 73 |
| Rendering (components, widgets, lit) | 47 |
| Garbage collection | 33 |
| JSON-LD | 19 |
| Set-up of widget libraries | 18 |
| Proxies | 12 |
| Caching and store | 10 |

Chromium's own counters, on warm runs: script about 97 ms, layout 19 ms, style 12 ms, all tasks about 410 ms (666 ms on the first run).

Here the cost is the size of the code and the chain of requests, not the data. WebAssembly would not help.

## What is in `index.js`

4.18 MB, 872 kB gzipped, 650 kB brotli. With its static chunks (`store`, `store-helpers`, `helpers`), a page downloads 5.9 MB, 1.18 MB gzipped.

| Content | Share of `index.js` |
| --- | ---: |
| TinyMCE (2.7 MB) | 63.5 % |
| sib-core itself | 5.9 % |
| Autolinker | 5.2 % |
| Quill | 5.2 % |
| markdown-it | 4.0 % |
| Showdown | 3.0 % |
| lodash-es | 2.0 % |
| Slim Select | 1.9 % |
| quill-delta-to-html | 1.7 % |
| entities | 1.6 % |
| Others | 6.0 % |

In the `store` chunk (1.64 MB), the largest modules are `@vocabulary/sh` (208 KiB) and `oidc-client-ts` (117 KiB). Comunica is in neither.

## JavaScript fixes made

- `CustomGetter.get` threw and caught an exception on each read of a property which is not an HTTP IRI.
- The store copied the whole list of subscribers to add one.
- `flattenAndCompact` compacted all the nodes with `Promise.all`, which overlaps no work and keeps them all in flight. They are now compacted one after the other, with the same calls.

| `example:node-dcat`, 10,000 datasets | Before | After |
| --- | ---: | ---: |
| Load | 6,950 ms | 5,497 ms |
| Queries | 1,254 ms | 575 ms |
| Peak memory | 811 MB | 439 MB |
| Load in Electron (`dist/store.js`, median of 5) | 7,405 ms | 6,067 ms |

## Oxigraph

### Start-up and download

| | Oxigraph | Comunica (`QueryEngine` bundled alone) |
| --- | ---: | ---: |
| Raw | 4.38 MB wasm + 51 kB JS | 5.47 MB (2.62 MB minified) |
| gzip | 1.55 MB + 8 kB | 962 kB (681 kB minified) |
| brotli | 1.04 MB + 7 kB | 574 kB (420 kB minified) |
| Start in Node | 17–20 ms | 730–780 ms |
| Start in Electron, local download included | 205 ms | 394 ms |

### Parsing (Node, ms)

| Datasets | 10 | 100 | 1,000 | 10,000 |
| --- | ---: | ---: | ---: | ---: |
| JSON-LD size | 7 kB | 66 kB | 650 kB | 6.6 MB |
| `JSON.parse` | <0.1 | 0.4 | 2.3 | 23 |
| `jsonld` flatten and compact (the store) | 9.6 | 29 | 201 | 4,255 |
| `jsonld.toRDF` | 3.7 | 14 | 100 | 3,543 |
| n3, Turtle | 1.7 | 4.7 | 20 | 305 |
| Oxigraph load, JSON-LD | 3.0 | 9.2 | 68 | 769 |
| Oxigraph load, Turtle | 1.9 | 6.2 | 47 | 986 |
| Oxigraph load, N-Quads | 1.8 | 8.1 | 90 | 1,515 |

In Electron, at 10,000 datasets: load about 850 ms, then dump and `JSON.parse` about 630 ms. The Node store of 192,239 quads adds 187 MB of resident memory.

### Cost of copying data (Node, ms)

| Datasets | 10 | 100 | 1,000 | 10,000 |
| --- | ---: | ---: | ---: | ---: |
| Text to UTF-8 and back (stand-in for copying the input) | <0.1 | <0.1 | 0.7 | 9 |
| `match()`, handles on the quads | 0.7 | 2.0 | 26 | 174 |
| `match()` and read each value | 3.6 | 9.2 | 92 | 1,915 |
| `match()` and build JavaScript objects | 5.4 | 10 | 139 | 3,118 |
| Dump as JSON-LD and `JSON.parse` | 2.3 | 7.2 | 60 | 683 |

The input is cheap to copy. The output is not: each value read from a quad crosses the boundary. A bulk dump is the only reasonable way out.

At 10,000 datasets, load and dump take 1.45 s against 4.3 s for flatten and compact, before converting the expanded dump to the form of the cache. A linear `flatten` in JavaScript would take about 0.7 s, for a total of about 2 s: the gain left for WebAssembly would be about 0.5 s or less, for 1 MB more to download.

### What is lost

Checked with Oxigraph:

- `"ldp:contains": []` disappears.
- A property given as `c, a, b` comes back as `b, a, c`: plain RDF values have no order.

### SPARQL

The queries of `SparqlQueryFactory` on generated Turtle indexes served over HTTP, as the Comunica engine would read them. "Entries" is the number of index entries per file. Both engines returned the same number of results. Oxigraph times include fetching and loading the files; Comunica's HTTP cache was cleared between runs.

| Query (files) | 100 entries, Comunica / Oxigraph | 1,000 entries | 10,000 entries |
| --- | ---: | ---: | ---: |
| Meta-meta index (1) | 202 / 9 ms | 1,420 / 22 ms | 18,005 / 234 ms |
| Meta index (1) | 233 / 4 ms | 1,839 / 20 ms | 22,974 / 197 ms |
| Index, `LIMIT 30` (1) | 188 / 3 ms | 1,333 / 18 ms | 461 / 177 ms |
| Name index (1) | 200 / 4 ms | 227 / 18 ms | 510 / 168 ms |
| Skill and city (2) | 2,380 / 7 ms | 54,477 / 37 ms | not run / 407 ms |
| Skill, city and name (3) | 6,417 / 8 ms | not run / – | not run / 526 ms |

On a loaded Oxigraph store, each query takes 0.6 to 66 ms. "not run": the three-file join at 1,000 entries had not finished when the benchmark reached its 15-minute limit, and the joins were then left out at 10,000. Comunica was used with its default settings, as in `SparqlQueryEngineComunica`: these join times might be improved without WebAssembly.
