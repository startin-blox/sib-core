// Refreshes the copies of the well-known JSON-LD contexts which the store
// answers without the network. Usage: npm run refresh-contexts
// The list must stay in step with the one of src/libs/store/contexts/index.ts.
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTEXTS = [
  {
    url: 'https://cdn.startinblox.com/owl/context.jsonld',
    file: 'owl-context.json',
  },
  {
    url: 'https://www.w3.org/ns/dcat3.jsonld',
    file: 'dcat3.json',
  },
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const directory = join(root, 'src/libs/store/contexts/copies');
const written = [];

for (const { url, file } of CONTEXTS) {
  const response = await fetch(url, {
    headers: { accept: 'application/ld+json' },
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const document = await response.json();
  if (
    typeof document !== 'object' ||
    document === null ||
    !('@context' in document)
  )
    throw new Error(`${url} did not answer a JSON-LD context document`);
  await writeFile(
    join(directory, file),
    `${JSON.stringify(document, null, 2)}\n`,
  );
  written.push(join(directory, file));
  console.log(`${url} -> ${relative(root, join(directory, file))}`);
}

// The copies are checked by `npm run lint` like any other file of the
// repository: format them, so that a refresh never leaves the lint failing.
try {
  execFileSync('npx', ['biome', 'format', '--write', ...written], {
    cwd: root,
    stdio: 'inherit',
  });
} catch {
  console.warn('Biome is not available: run `npm run lint-fix` by hand.');
}
