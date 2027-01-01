// Generates the DCAT catalogue of the example: a fixed seed gives the same
// file on each run. Usage: node examples/node-dcat/generate.mjs [options]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

const DEFAULT_DATASETS = 10000;
const DEFAULT_SEED = 20240118;
/** The generated file, which is not committed. */
export const DEFAULT_FILE = resolve(HERE, 'catalogue.jsonld');

const CONTEXT = {
  dcat: 'http://www.w3.org/ns/dcat#',
  dct: 'http://purl.org/dc/terms/',
  foaf: 'http://xmlns.com/foaf/0.1/',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
};

const PUBLISHERS = 50;
const KEYWORDS = 40;
const FORMATS = ['CSV', 'JSON', 'Parquet', 'XML', 'GeoJSON'];

/**
 * mulberry32: a small generator whose sequence only depends on its seed.
 * @param {number} seed
 * @returns {() => number} the next number of the sequence, in [0, 1)
 */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
 * The catalogue: a dcat:Catalog whose datasets are embedded, each with a
 * publisher, one to three distributions and two to five keywords.
 * @param {object} options - `datasets` count and `seed` of the random values
 * @returns {object} the JSON-LD document
 */
function buildCatalogue({ datasets, seed }) {
  const random = seededRandom(seed);
  const pick = list => list[Math.floor(random() * list.length)];
  const between = (min, max) => min + Math.floor(random() * (max - min + 1));

  const publishers = Array.from({ length: PUBLISHERS }, (_, index) => ({
    '@id': `/publishers/${index}`,
    '@type': 'foaf:Agent',
    'foaf:name': `Publisher ${index}`,
  }));
  const keywords = Array.from(
    { length: KEYWORDS },
    (_, index) => `keyword-${index}`,
  );

  const list = [];
  for (let index = 0; index < datasets; index++) {
    const distributions = Array.from({ length: between(1, 3) }, (_, rank) => ({
      '@id': `/datasets/${index}/distributions/${rank}`,
      '@type': 'dcat:Distribution',
      'dct:title': `Distribution ${rank} of dataset ${index}`,
      'dct:format': pick(FORMATS),
      'dcat:byteSize': between(1_000, 1_000_000_000),
    }));
    const datasetKeywords = [];
    while (datasetKeywords.length < between(2, 5)) {
      const keyword = pick(keywords);
      if (!datasetKeywords.includes(keyword)) datasetKeywords.push(keyword);
    }
    const month = String(between(1, 12)).padStart(2, '0');
    const day = String(between(1, 28)).padStart(2, '0');
    list.push({
      '@id': `/datasets/${index}`,
      '@type': 'dcat:Dataset',
      'dct:title': `Dataset ${index}`,
      'dct:description': `Synthetic dataset number ${index}.`,
      'dct:issued': {
        '@value': `${between(2015, 2024)}-${month}-${day}`,
        '@type': 'xsd:date',
      },
      'dct:publisher': pick(publishers),
      'dcat:keyword': datasetKeywords,
      'dcat:distribution': distributions,
    });
  }

  return {
    '@context': CONTEXT,
    '@id': '/catalogue',
    '@type': 'dcat:Catalog',
    'dct:title': 'Synthetic DCAT catalogue',
    'dct:description': `${datasets} datasets generated from seed ${seed}.`,
    'dcat:dataset': list,
  };
}

// Only when run directly: benchmark.mjs imports the path of the file.
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseOptions(process.argv.slice(2));
  const datasets = Number(options.datasets ?? DEFAULT_DATASETS);
  const seed = Number(options.seed ?? DEFAULT_SEED);
  const file = resolve(String(options.out ?? DEFAULT_FILE));
  if (!Number.isInteger(datasets) || datasets < 1) {
    console.error(`--datasets must be a positive integer, got ${datasets}`);
    process.exit(1);
  }
  if (!Number.isInteger(seed)) {
    console.error(`--seed must be an integer, got ${seed}`);
    process.exit(1);
  }

  const started = performance.now();
  const json = JSON.stringify(buildCatalogue({ datasets, seed }));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, json);
  const seconds = (performance.now() - started) / 1000;
  console.log(
    `Wrote ${datasets} datasets (seed ${seed}) to ${file}: ` +
      `${(json.length / 1024 / 1024).toFixed(1)} MB in ${seconds.toFixed(1)} s`,
  );
}
