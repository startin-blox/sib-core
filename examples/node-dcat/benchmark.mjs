// Serves the generated catalogue, loads it through the store, and measures what
// it costs. Usage: node examples/node-dcat/benchmark.mjs [--runs=5] [--file=path]
// [--json] [--once]
//
// A run is made in a process of its own, so that its peak memory is its own and
// that it starts with an empty store. This script runs several of them and
// reports their median.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_FILE } from './generate.mjs';

const SCRIPT = fileURLToPath(import.meta.url);
const STORE = '@startinblox/core/store';
/** What a run prints before its result, as the store also writes to stdout. */
const RESULT = 'node-dcat result: ';
/** The values the filters look for. */
const KEYWORD = 'keyword-3';
const PUBLISHER = 'Publisher 7';
const FORMAT = 'CSV';

/** Options given as `--name=value`; an option without value is `true` */
function parseOptions(args) {
  return Object.fromEntries(
    args.map(arg => {
      const [name, value] = arg.replace(/^--/, '').split(/=(.*)/s);
      return [name, value ?? true];
    }),
  );
}

/**
 * A property which holds one resource, several, or none: the store compacts a
 * list of one item to that item alone.
 */
function asList(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * The resources of a property which holds several: the store reads such a
 * property as the references of its resources, which `getData` resolves. A
 * property which holds one resource alone reads as that resource.
 */
async function nestedResources(store, dataset, property) {
  const resources = [];
  for (const reference of asList(await dataset[property])) {
    resources.push(await store.getData(reference['@id']));
  }
  return resources;
}

/** Number of datasets which match */
async function countMatching(datasets, matches) {
  let count = 0;
  for (const dataset of datasets) {
    if (await matches(dataset)) count++;
  }
  return count;
}

/** Whether one of the distributions of the dataset has the format */
async function hasFormat(store, dataset) {
  for (const distribution of await nestedResources(
    store,
    dataset,
    'dcat:distribution',
  )) {
    if ((await distribution['dct:format']) === FORMAT) return true;
  }
  return false;
}

/** What is read through the store, with the result of each step */
const QUERIES = [
  {
    name: 'list',
    async run({ catalogue }) {
      return { datasets: (await catalogue['listPredicate']).length };
    },
  },
  {
    name: 'read nested properties',
    async run({ store, catalogue }) {
      const publishers = new Set();
      const formats = new Set();
      let distributions = 0;
      let keywords = 0;
      for (const dataset of await catalogue['listPredicate']) {
        publishers.add(await dataset['dct:publisher.foaf:name']);
        keywords += asList(await dataset['dcat:keyword']).length;
        for (const distribution of await nestedResources(
          store,
          dataset,
          'dcat:distribution',
        )) {
          formats.add(await distribution['dct:format']);
          distributions++;
        }
      }
      return {
        distributions,
        formats: formats.size,
        keywords,
        publishers: publishers.size,
      };
    },
  },
  {
    name: 'filter keyword',
    async run({ catalogue }) {
      const datasets = await catalogue['listPredicate'];
      const count = await countMatching(datasets, async dataset =>
        asList(await dataset['dcat:keyword']).includes(KEYWORD),
      );
      return { datasets: count };
    },
  },
  {
    name: 'filter publisher',
    async run({ catalogue }) {
      const datasets = await catalogue['listPredicate'];
      const count = await countMatching(
        datasets,
        async dataset =>
          (await dataset['dct:publisher.foaf:name']) === PUBLISHER,
      );
      return { datasets: count };
    },
  },
  {
    name: 'filter format',
    async run({ store, catalogue }) {
      const datasets = await catalogue['listPredicate'];
      const count = await countMatching(datasets, dataset =>
        hasFormat(store, dataset),
      );
      return { datasets: count };
    },
  },
  {
    name: 'filter keyword + format',
    async run({ store, catalogue }) {
      const datasets = await catalogue['listPredicate'];
      const count = await countMatching(
        datasets,
        async dataset =>
          asList(await dataset['dcat:keyword']).includes(KEYWORD) &&
          (await hasFormat(store, dataset)),
      );
      return { datasets: count };
    },
  },
];

/**
 * The results the queries must give, read in the JSON of the file without the
 * store.
 */
function referenceResults(catalogue) {
  const datasets = catalogue['dcat:dataset'];
  const formats = dataset =>
    dataset['dcat:distribution'].map(
      distribution => distribution['dct:format'],
    );
  const hasKeyword = dataset => dataset['dcat:keyword'].includes(KEYWORD);
  const publisher = dataset => dataset['dct:publisher']['foaf:name'];
  const samePublisher = dataset => publisher(dataset) === PUBLISHER;

  return {
    list: { datasets: datasets.length },
    'read nested properties': {
      distributions: datasets.reduce(
        (sum, dataset) => sum + dataset['dcat:distribution'].length,
        0,
      ),
      formats: new Set(datasets.flatMap(formats)).size,
      keywords: datasets.reduce(
        (sum, dataset) => sum + dataset['dcat:keyword'].length,
        0,
      ),
      publishers: new Set(datasets.map(publisher)).size,
    },
    'filter keyword': {
      datasets: datasets.filter(hasKeyword).length,
    },
    'filter publisher': {
      datasets: datasets.filter(samePublisher).length,
    },
    'filter format': {
      datasets: datasets.filter(dataset => formats(dataset).includes(FORMAT))
        .length,
    },
    'filter keyword + format': {
      datasets: datasets.filter(
        dataset => hasKeyword(dataset) && formats(dataset).includes(FORMAT),
      ).length,
    },
  };
}

/**
 * One run: serve the catalogue, load it, run the queries.
 * @returns {Promise<object>} times in ms, peak memory in MB, and the results
 */
async function runOnce(file) {
  const server = createServer((request, response) => {
    if (request.url !== '/catalogue') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/ld+json' });
    createReadStream(file).pipe(response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/catalogue`;

  try {
    const built = fileURLToPath(import.meta.resolve(STORE));
    if (!existsSync(built)) {
      throw new Error(`${built} is missing: run \`npm run build\` first`);
    }
    const { sibStore } = await import(STORE);

    const started = performance.now();
    const catalogue = await sibStore.getData(url);
    const loadMs = performance.now() - started;
    if (!catalogue) throw new Error(`The store did not load ${url}`);

    const queries = [];
    const results = {};
    for (const query of QUERIES) {
      const queryStarted = performance.now();
      const result = await query.run({ store: sibStore, catalogue });
      queries.push({
        name: query.name,
        ms: performance.now() - queryStarted,
        result,
      });
      results[query.name] = result;
    }
    const queryMs = queries.reduce((sum, query) => sum + query.ms, 0);
    const peakMemoryMb = process.resourceUsage().maxRSS / 1024;
    return { loadMs, queryMs, peakMemoryMb, queries, results };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** A run in a process of its own */
function runInChildProcess(file) {
  const child = spawnSync(
    process.execPath,
    [SCRIPT, '--once', `--file=${file}`],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const line = child.stdout
    .split('\n')
    .find(output => output.startsWith(RESULT));
  if (child.status !== 0 || !line) {
    throw new Error(`A run failed with the status ${child.status}`);
  }
  return JSON.parse(line.slice(RESULT.length));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

const round = value => Math.round(value * 10) / 10;

/** Median of each measure of the runs, with the result of each query */
function summarize(runs) {
  const medianOf = pick => round(median(runs.map(pick)));
  return {
    datasets: runs[0].results.list.datasets,
    runs: runs.length,
    median: {
      loadMs: medianOf(run => run.loadMs),
      queryMs: medianOf(run => run.queryMs),
      peakMemoryMb: medianOf(run => run.peakMemoryMb),
    },
    queries: runs[0].queries.map((query, index) => ({
      name: query.name,
      medianMs: medianOf(run => run.queries[index].ms),
      result: query.result,
    })),
    allRuns: runs.map(run => ({
      loadMs: round(run.loadMs),
      queryMs: round(run.queryMs),
      peakMemoryMb: round(run.peakMemoryMb),
    })),
  };
}

/** "20012 distributions, 5 formats": what a query found */
function describe(result) {
  return Object.entries(result)
    .map(([name, value]) => `${value} ${name}`)
    .join(', ');
}

function report(summary) {
  const { median: measures } = summary;
  const row = (name, value, unit) =>
    `  ${name.padEnd(26)} ${String(value).padStart(8)} ${unit}`;
  console.log(
    `node-dcat: ${summary.datasets} datasets, median of ${summary.runs} ` +
      `run${summary.runs === 1 ? '' : 's'}`,
  );
  console.log(row('load', measures.loadMs, 'ms'));
  console.log(row('queries', measures.queryMs, 'ms'));
  console.log(row('peak memory', measures.peakMemoryMb, 'MB'));
  for (const query of summary.queries) {
    console.log(
      `${row(query.name, query.medianMs, 'ms')}   ${describe(query.result)}`,
    );
  }
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const runs = Number(options.runs ?? 5);
  const file = resolve(String(options.file ?? DEFAULT_FILE));

  if (!existsSync(file)) {
    throw new Error(
      `${file} is missing: run \`node examples/node-dcat/generate.mjs\` first`,
    );
  }
  if (options.once) {
    console.log(RESULT + JSON.stringify(await runOnce(file)));
    return;
  }
  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error(`--runs must be a positive integer, got ${options.runs}`);
  }

  const expected = referenceResults(JSON.parse(readFileSync(file, 'utf8')));
  const measures = [];
  for (let index = 0; index < runs; index++) {
    const run = runInChildProcess(file);
    // The same data as the file holds, or the times mean nothing
    assert.deepStrictEqual(run.results, expected);
    measures.push(run);
  }

  const summary = summarize(measures);
  if (!options.json) report(summary);
  console.log(JSON.stringify(summary, null, 2));
}

// Only when run directly: a run in a child process executes this file too.
if (resolve(process.argv[1]) === SCRIPT) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}
