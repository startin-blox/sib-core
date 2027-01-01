// Installs a packed @startinblox/store in an empty folder, then uses it in Node.
// Usage: node .github/store/smoke.mjs startinblox-store-X.Y.Z.tgz
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const archive = resolve(process.argv[2]);
const dir = mkdtempSync(join(tmpdir(), 'store-smoke-'));
writeFileSync(join(dir, 'package.json'), '{"type":"module","private":true}');
execFileSync('npm', ['install', '--no-audit', '--no-fund', archive], {
  cwd: dir,
  stdio: 'inherit',
});
assert.deepEqual(
  readdirSync(join(dir, 'node_modules')).filter(f => !f.startsWith('.')),
  ['@startinblox'],
  'the package must not need other packages',
);
writeFileSync(
  join(dir, 'use.js'),
  `import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { sibStore } from '@startinblox/store';

const user = { '@context': { '@vocab': 'https://example.org/' }, name: 'Grace' };
const server = createServer(async (req, res) => {
  if (req.method === 'PATCH') {
    let body = '';
    for await (const chunk of req) body += chunk;
    user.name = JSON.parse(body).name;
  }
  res.setHeader('content-type', 'application/ld+json');
  res.end(JSON.stringify({ ...user, '@id': id }));
});
await new Promise(ready => server.listen(0, '127.0.0.1', ready));
const id = \`http://127.0.0.1:\${server.address().port}/users/1/\`;
assert.equal(await (await sibStore.getData(id)).name, 'Grace');
await sibStore.patch({ '@context': user['@context'], name: 'Ada' }, id);
assert.equal(user.name, 'Ada');
assert.equal(await (await sibStore.getData(id)).name, 'Ada');
server.closeAllConnections();
server.close();
`,
);
// A process that does not stop by itself fails here
execFileSync(process.execPath, ['use.js'], {
  cwd: dir,
  timeout: 30_000,
  stdio: ['ignore', 'ignore', 'inherit'],
});
console.log('The package installs alone, reads and saves in Node.');
