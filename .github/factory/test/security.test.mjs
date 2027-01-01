import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addedAlerts } from '../alerts.mjs';
import { newAdvisories, packageProblems } from '../dependencies.mjs';

const FACTORY_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const lock = packages => ({ packages: { '': {}, ...packages } });
const npm = (name, extra) => ({
  version: '1.0.0',
  resolved: `https://registry.npmjs.org/${name}/-/x-1.0.0.tgz`,
  integrity: 'sha512-x',
  ...extra,
});

test('accepts usual packages, and what was there before', () => {
  const old = {
    'node_modules/old': {
      version: '1.0.0',
      resolved: 'https://else.where/x.tgz',
    },
  };
  const after = lock({
    ...old,
    'node_modules/a': npm('a'),
    'node_modules/a/node_modules/@b/c': npm('@b/c'),
    'node_modules/alias': npm('real', { name: 'real' }),
  });
  assert.deepEqual(packageProblems(lock(old), after), []);
});

test('refuses packages from elsewhere, disguised, unchecked, or with a script', () => {
  const problems = packages => packageProblems(lock({}), lock(packages)).join();
  assert.match(
    problems({
      'node_modules/a': npm('a', {
        resolved: 'https://registry.npmjs.org.evil.example/a/-/a.tgz',
      }),
    }),
    /comes from/,
  );
  assert.match(problems({ 'node_modules/a': npm('b') }), /is in fact/);
  assert.match(
    problems({ 'node_modules/a': npm('a', { integrity: undefined }) }),
    /no checksum/,
  );
  assert.match(
    problems({ 'node_modules/a': npm('a', { hasInstallScript: true }) }),
    /runs a script/,
  );
});

test('refuses only new serious advisories, and a failed audit', () => {
  const report = (...list) => ({
    vulnerabilities: {
      x: {
        via: [
          'y',
          ...list.map(([url, severity]) => ({
            url,
            severity,
            name: 'x',
            title: url,
          })),
        ],
      },
    },
  });
  assert.deepEqual(
    newAdvisories(
      report(['1', 'high']),
      report(['1', 'high'], ['2', 'critical'], ['3', 'low']),
    ).map(a => a.url),
    ['2'],
  );
  assert.throws(() => newAdvisories(report(), { message: 'down' }), /down/);
});

test('refuses only new serious alerts', () => {
  const alert = (number, level) => ({
    number,
    rule: { security_severity_level: level },
  });
  assert.deepEqual(
    addedAlerts(
      [alert(1, 'high')],
      [alert(1, 'high'), alert(2, 'high'), alert(3, 'medium'), alert(4)],
    ).map(a => a.number),
    [2],
  );
});

/** One run of an agent that executes `code`, then the check made before publishing. */
function work(code, key = 'the-key-of-the-factory-0123456789') {
  const dir = mkdtempSync(join(tmpdir(), 'factory-secret-'));
  const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8' }).trim();
  for (const d of ['seed', 'bin']) mkdirSync(join(dir, d));
  git('-C', join(dir, 'seed'), 'init', '-q', '-b', 'beta');
  git(
    '-C',
    join(dir, 'seed'),
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'seed',
  );
  for (const d of ['work', 'pub'])
    git('clone', '-q', join(dir, 'seed'), join(dir, d));
  writeFileSync(join(dir, 'issue.json'), '{"number":7,"title":"t","body":"b"}');
  writeFileSync(
    join(dir, 'bin/opencode'),
    `#!/bin/bash\n${code}\necho '{"type":"step_finish","part":{"cost":0.01}}'\n`,
    { mode: 0o755 },
  );
  const out = join(dir, 'out');
  const env = {
    PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
    HOME: dir,
    OUT: out,
    FACTORY_DIR,
    BASE_REF: 'HEAD',
  };
  const agent = spawnSync(join(FACTORY_DIR, 'run-agent.sh'), {
    encoding: 'utf8',
    env: {
      ...env,
      WORK: join(dir, 'work'),
      ISSUE_FILE: join(dir, 'issue.json'),
      MODEL: 'fake/fake',
      OPENROUTER_API_KEY: key,
    },
  });
  const check = spawnSync(join(FACTORY_DIR, 'check-work.sh'), {
    encoding: 'utf8',
    env: { ...env, WORK: join(dir, 'pub') },
  });
  return {
    agent,
    check,
    bundle: existsSync(join(out, 'work.bundle')),
    published: existsSync(join(out, 'published.txt')),
    summary: readFileSync(join(out, 'summary.md'), 'utf8'),
    result: JSON.parse(readFileSync(join(out, 'result.json'), 'utf8')),
  };
}
const say = text => `echo '{"type":"text","part":{"text":"'${text}'"}}'`;

test('the key of the factory is never kept, even in a commit that removes it', () => {
  for (const code of [
    'echo "$OPENROUTER_API_KEY" > a; git add a; git commit -qm x; git rm -q a; git commit -qm y',
    'printf %s "$OPENROUTER_API_KEY" | base64 > a',
    `echo b > a; ${say('$OPENROUTER_API_KEY')}`,
  ]) {
    const r = work(code);
    assert.equal(r.agent.status, 0, r.agent.stderr);
    assert.equal(r.bundle, false, code);
    assert.equal(r.published, false);
    assert.equal(r.result.finished, false);
    assert.match(r.summary, /Replace the key/);
    assert.ok(!`${r.agent.stdout}${r.summary}`.includes('the-key-of'));
  }
});

test('work that holds something like a key is refused, and other work is accepted', () => {
  const token = `ghp_${'a1'.repeat(18)}`;
  const refused = work(`echo ${token} > a`);
  assert.equal(refused.check.status, 3);
  assert.match(refused.check.stderr, /looks like a password/);
  assert.ok(!refused.check.stderr.includes(token));
  const accepted = work(`echo hello > a; ${say('Done')}`);
  assert.equal(accepted.check.status, 0, accepted.check.stderr);
  assert.ok(accepted.bundle);
});
