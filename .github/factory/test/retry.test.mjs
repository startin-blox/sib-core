// Runs run-agent.sh with a stand-in for the agent CLI that crashes on demand.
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
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../run-agent.sh', import.meta.url));
const STEP = '{"type":"step_finish","part":{"cost":0.01}}';
const TEXT = '{"type":"text","part":{"text":"Done"}}';

/** Runs the agent; `attempts` holds the shell code of each run of the CLI. */
function run(attempts, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-retry-'));
  const work = join(dir, 'work');
  const bin = join(dir, 'bin');
  mkdirSync(work);
  mkdirSync(bin);
  const git = (...args) => execFileSync('git', ['-C', work, ...args]);
  git('init', '-q');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@example.com');
  git('commit', '-q', '--allow-empty', '-m', 'seed');
  writeFileSync(
    join(dir, 'issue.json'),
    JSON.stringify({ number: 7, title: 'Do it', body: 'Body' }),
  );
  const cases = attempts.map((code, i) => `${i + 1}) ${code};;`).join('\n');
  writeFileSync(
    join(bin, 'opencode'),
    `#!/bin/bash\n[ "$1" != models ] || { echo models >> "${dir}/models"; echo openrouter/some/model; exit 0; }\necho x >> "${dir}/count"\ncase $(wc -l < "${dir}/count") in\n${cases}\nesac\n`,
    { mode: 0o755 },
  );
  const { status, stdout, stderr } = spawnSync(SCRIPT, {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      OUT: join(dir, 'out'),
      WORK: work,
      ISSUE_FILE: join(dir, 'issue.json'),
      MODEL: 'fake/fake',
      RETRY_SECONDS: '0',
      ...env,
    },
  });
  assert.equal(status, 0, stderr);
  return {
    dir,
    log: stdout,
    runs: readFileSync(join(dir, 'count'), 'utf8').trim().split('\n').length,
    result: JSON.parse(readFileSync(join(dir, 'out/result.json'), 'utf8')),
  };
}

test('a crash before the first step is shown, and tried once more', () => {
  const r = run([
    'echo "database is locked" >&2; exit 1',
    `echo '${STEP}'; echo '${TEXT}'`,
  ]);
  assert.equal(r.runs, 2);
  assert.match(r.log, /exit 1[\s\S]*database is locked/);
  assert.deepEqual([r.result.finished, r.result.steps], [true, 1]);
});
test('a second crash ends the run', () => {
  const r = run(['echo first >&2; exit 1', 'echo second >&2; exit 1']);
  assert.equal(r.runs, 2);
  assert.match(r.log, /first[\s\S]*second/);
  assert.deepEqual([r.result.finished, r.result.exit], [false, 1]);
});
test('a crash after a step is not tried again, nor shown', () => {
  const r = run([`echo '${STEP}'; echo private >&2; exit 1`]);
  assert.equal(r.runs, 1);
  assert.doesNotMatch(r.log, /private/);
  assert.equal(r.result.finished, false);
});
test('a limit reached before the first step is not tried again', () => {
  const r = run(['sleep 20'], { MAX_MINUTES: '0.01' });
  assert.equal(r.runs, 1);
  assert.equal(r.result.exit, 124);
});
test('the list of models is fetched before a cloud model starts', () => {
  const done = [`echo '${STEP}'; echo '${TEXT}'`];
  const cloud = run(done, { MODEL: 'openrouter/some/model' });
  assert.ok(existsSync(join(cloud.dir, 'models')));
  assert.equal(cloud.runs, 1);
  assert.doesNotMatch(cloud.log, /::warning::/);
  const unknown = run(done, { MODEL: 'openrouter/some/other' });
  assert.match(unknown.log, /::warning::openrouter\/some\/other is not in/);
  assert.ok(!existsSync(join(run(done, { MODEL: 'local/x' }).dir, 'models')));
});
