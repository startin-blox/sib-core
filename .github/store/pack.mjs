// Assembles the @startinblox/store package from two finished builds: `npm run build`, for browsers, and
// `npx vite build --config .github/store/vite.config.mjs`, for Node.
// Usage: node .github/store/pack.mjs VERSION [DIST] [NODE_DIST] [OUT]
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');

/** The store stays in 0.x while its API may change. */
export const isValidVersion = version =>
  /^0\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/.test(
    version ?? '',
  );

/** Files that `entry` imports from the build, itself included. */
export function reachable(entry, read) {
  const files = new Set();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop();
    if (files.has(file)) continue;
    files.add(file);
    const imports = read(file).matchAll(
      /(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g,
    );
    for (const [, path] of imports)
      queue.push(posix.join(posix.dirname(file), path));
  }
  return [...files].sort();
}

export function manifest(version, core) {
  return {
    name: '@startinblox/store',
    version,
    description:
      'The data store of Startin’blox: loads, caches and updates linked data (JSON-LD, LDP, DCAT). For browsers and Node.',
    type: 'module',
    main: './dist/store.js',
    exports: {
      '.': { node: './dist/node/store.js', default: './dist/store.js' },
      './package.json': './package.json',
    },
    engines: { node: '>=22' },
    files: ['dist'],
    license: core.license,
    // npm compares this address with the repository that publishes
    repository: core.repository,
    publishConfig: { access: 'public' },
  };
}

export function pack(version, dist, nodeDist, out) {
  if (!isValidVersion(version))
    throw new Error(`Expected a 0.x version, such as 0.1.0, not "${version}"`);
  if (existsSync(out) && readdirSync(out).length > 0)
    throw new Error(`${out} is not empty`);
  const files = reachable('store.js', f => readFileSync(join(dist, f), 'utf8'));
  for (const file of files) {
    mkdirSync(dirname(join(out, 'dist', file)), { recursive: true });
    copyFileSync(join(dist, file), join(out, 'dist', file));
  }
  // This build holds the store only
  cpSync(nodeDist, join(out, 'dist/node'), { recursive: true });
  const core = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  writeFileSync(
    join(out, 'package.json'),
    `${JSON.stringify(manifest(version, core), null, 2)}\n`,
  );
  copyFileSync(join(HERE, 'README.md'), join(out, 'README.md'));
  copyFileSync(join(ROOT, 'LICENSE'), join(out, 'LICENSE'));
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [
    version,
    dist = 'dist',
    nodeDist = 'dist-store-node',
    out = 'store-package',
  ] = process.argv.slice(2);
  console.log(pack(version, dist, nodeDist, out).join('\n'));
}
