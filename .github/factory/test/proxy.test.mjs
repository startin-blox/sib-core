import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../local/proxy.mjs', import.meta.url));

test('the filter refuses every host and port that is not listed', async t => {
  const list = join(mkdtempSync(join(tmpdir(), 'proxy-')), 'hosts.json');
  writeFileSync(list, '["allowed.invalid"]');
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, PORT: '0', ALLOWED_HOSTS: list },
  });
  t.after(() => child.kill());
  const port = await new Promise(resolve =>
    child.stdout.on('data', d => {
      const m = String(d).match(/listening on (\d+)/);
      if (m) resolve(Number(m[1]));
    }),
  );
  const secret = createServer((_req, res) => res.end('secret'));
  await new Promise(resolve => secret.listen(0, '127.0.0.1', resolve));
  t.after(() => secret.close());
  const inside = `127.0.0.1:${secret.address().port}`;

  const ask = (method, path) =>
    new Promise(resolve => {
      const req = request({ host: '127.0.0.1', port, method, path });
      req.on('connect', (res, socket) => {
        socket.destroy();
        resolve(res.statusCode);
      });
      req.on('response', res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', () => resolve('closed'));
      req.end();
    });
  assert.equal(await ask('CONNECT', 'api.github.com:443'), 403);
  assert.equal(await ask('CONNECT', inside), 403);
  assert.equal(await ask('CONNECT', 'allowed.invalid:22'), 403);
  assert.equal(await ask('CONNECT', 'x.allowed.invalid:443'), 403);
  assert.equal(await ask('GET', `http://${inside}/`), 403);
  assert.equal(await ask('POST', 'http://allowed.invalid/'), 403);
  // Accepted, then fails because the name does not exist
  assert.equal(await ask('CONNECT', 'allowed.invalid:443'), 'closed');
  assert.equal(await ask('GET', 'http://allowed.invalid/'), 502);
});
