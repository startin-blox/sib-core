// Runs the scripts the way the workflow does, and reads what they print.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const script = name => fileURLToPath(new URL(`../${name}`, import.meta.url));

test('budget.mjs sends the key and prints its decision', async () => {
  const data = { usage_monthly: 1, limit: 80, limit_remaining: 79 };
  let sent;
  const server = createServer((req, res) => {
    sent = req.headers.authorization;
    res.end(JSON.stringify({ data }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    OPENROUTER_API_KEY: 'k',
    KEY_URL: `http://127.0.0.1:${server.address().port}`,
  };
  const start = await run(process.execPath, [script('budget.mjs')], { env });
  assert.equal(JSON.parse(start.stdout).ok, true);
  assert.equal(sent, 'Bearer k');
  const paused = await run(process.execPath, [script('budget.mjs')], {
    env: { ...env, PAUSED: 'true' },
  });
  assert.equal(JSON.parse(paused.stdout).ok, false);
  server.close();
});

test('pick.mjs reads GitHub and prints its choice', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'factory-gh-'));
  const answers = {
    'issues?state': [
      {
        number: 4,
        user: { login: 'me' },
        body: '',
        labels: [{ name: 'agent:go' }, { name: 'tier:standard' }],
      },
      { number: 5, pull_request: {}, user: { login: 'me' }, labels: [] },
    ],
    'pulls?state': [],
    'issues/4/events': [
      { event: 'labeled', label: { name: 'agent:go' }, actor: { login: 'me' } },
    ],
    'collaborators/me/permission': { permission: 'admin' },
  };
  const cases = Object.entries(answers)
    .map(([k, v]) => `*'${k}'*) echo '${JSON.stringify([v])}';;`)
    .join('\n');
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/bash\ncase "$*" in\n${cases}\n*) exit 1;;\nesac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    GITHUB_REPOSITORY: 'o/r',
  };
  const { stdout } = await run(process.execPath, [script('pick.mjs')], { env });
  const choice = JSON.parse(stdout);
  assert.deepEqual([choice.issue, choice.tier], [4, 'standard']);
});
