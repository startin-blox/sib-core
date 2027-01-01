// Runs the real agent CLI against a fake model, then publishes to a local remote with a stubbed `gh`.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const FACTORY_DIR = fileURLToPath(new URL('..', import.meta.url));
const skip =
  spawnSync('opencode', ['--version']).status !== 0 &&
  'opencode is not installed';

/** Runs one scripted agent session. Each script entry is a bash command, or { text }. */
async function scenario(script, limits = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-'));
  const git = (cwd, ...a) =>
    execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim();
  const seed = join(dir, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'beta');
  git(seed, 'config', 'user.name', 't');
  git(seed, 'config', 'user.email', 't@example.com');
  writeFileSync(join(seed, 'a.txt'), 'one\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-qm', 'seed');
  for (const clone of ['origin.git', 'work', 'pub'])
    execFileSync('git', [
      'clone',
      '-q',
      ...(clone.endsWith('.git') ? ['--bare'] : []),
      clone === 'origin.git' ? seed : join(dir, 'origin.git'),
      join(dir, clone),
    ]);

  let turn = 0;
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', d => {
      body += d;
    });
    req.on('end', () => {
      const request = JSON.parse(body || '{}');
      // Title generation and similar side calls have no tools.
      let step = { text: 'title' };
      if (request.tools?.length > 0) {
        seen.push(request);
        step = script[Math.min(turn, script.length - 1)];
        turn += 1;
      }
      const delta =
        step.text !== undefined
          ? { role: 'assistant', content: step.text }
          : {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: `call_${turn}`,
                  type: 'function',
                  function: {
                    name: 'bash',
                    arguments: JSON.stringify({
                      command: step,
                      description: 'step',
                    }),
                  },
                },
              ],
            };
      const chunk = (d, finish, usage) =>
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta: d, finish_reason: finish }], ...(usage && { usage }) })}\n\n`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `${
          chunk(delta, null) +
          chunk({}, step.text !== undefined ? 'stop' : 'tool_calls', {
            prompt_tokens: 1000,
            completion_tokens: 100,
            total_tokens: 1100,
          })
        }data: [DONE]\n\n`,
      );
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));

  const out = join(dir, 'out');
  writeFileSync(
    join(dir, 'issue.json'),
    JSON.stringify({
      number: 7,
      title: 'Do it',
      body: 'Body `$(touch pwned)`',
    }),
  );
  const home = join(dir, 'home');
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    OUT: out,
    WORK: join(dir, 'work'),
    ISSUE_FILE: join(dir, 'issue.json'),
    MODEL: 'fake/fake',
    MAX_MINUTES: '1',
    ...limits,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      provider: {
        fake: {
          npm: '@ai-sdk/openai-compatible',
          options: {
            baseURL: `http://127.0.0.1:${server.address().port}/v1`,
            apiKey: 'x',
          },
          models: {
            fake: {
              name: 'fake',
              tool_call: true,
              cost: { input: 1, output: 10 },
              limit: { context: 100000, output: 8000 },
            },
          },
        },
      },
    }),
  };
  mkdirSync(home);
  const agent = await new Promise(resolve => {
    const p = spawn(join(FACTORY_DIR, 'run-agent.sh'), { env });
    let log = '';
    p.stdout.on('data', d => {
      log += d;
    });
    p.stderr.on('data', d => {
      log += d;
    });
    p.on('close', code => resolve({ code, log }));
  });
  server.close();
  assert.equal(agent.code, 0, agent.log);

  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/bash\nprintf '%s\\n' "$*" >> "${dir}/gh.log"\n[[ "$*" != *"--body-file -"* ]] || cat >> "${dir}/gh.log"\ncase "$1 $2" in "issue view") echo "Do it";; "pr create") echo https://example.test/pr/1;; esac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  const pub = spawnSync(join(FACTORY_DIR, 'publish.sh'), {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: home,
      OUT: out,
      WORK: join(dir, 'pub'),
      FACTORY_DIR,
      ISSUE: '7',
      BASE: 'beta',
      RUN_URL: 'https://example.test/run',
      GITHUB_RUN_ID: '99',
    },
  });
  assert.equal(pub.status, 0, pub.stderr);
  return {
    dir,
    seen,
    turns: turn,
    git,
    result: JSON.parse(readFileSync(join(out, 'result.json'), 'utf8')),
    events: readFileSync(join(out, 'events.jsonl'), 'utf8'),
    body: existsSync(join(out, 'body.md'))
      ? readFileSync(join(out, 'body.md'), 'utf8')
      : '',
    gh: readFileSync(join(dir, 'gh.log'), 'utf8'),
    branches: git(join(dir, 'origin.git'), 'branch', '--list', 'agent/*'),
  };
}
const opts = { skip, concurrency: true, timeout: 90_000 };

test('a finished issue becomes a draft PR, with its cost', opts, async () => {
  const r = await scenario([
    'echo two >> a.txt && git commit -qam "fix: two"',
    { text: 'Done, ping @someone' },
  ]);
  assert.match(r.branches, /agent\/issue-7-99/);
  assert.equal(
    r.git(join(r.dir, 'origin.git'), 'show', 'agent/issue-7-99:a.txt'),
    'one\ntwo',
  );
  assert.match(r.gh, /pr create --draft --base beta/);
  assert.match(r.gh, /workflow run ci\.yml --ref agent\/issue-7-99/);
  assert.match(r.gh, /workflow run security\.yml --ref agent\/issue-7-99/);
  assert.match(r.body, /ping @\u200bsomeone/);
  assert.equal(r.result.steps, 2);
  assert.equal(r.result.finished, true);
  assert.ok(r.result.cost > 0, `cost ${r.result.cost}`);
  assert.ok(JSON.stringify(r.seen[0].messages).includes('Issue #7: Do it'));
  assert.ok(!existsSync(join(r.dir, 'work', 'pwned')));
});
test(
  'uncommitted work is kept, and the test helper is not committed',
  opts,
  async () => {
    const r = await scenario(['echo new > b.txt', { text: 'ok' }]);
    assert.equal(
      r.git(
        join(r.dir, 'origin.git'),
        'diff',
        '--name-only',
        'beta',
        'agent/issue-7-99',
      ),
      'b.txt',
    );
  },
);
test('changes to workflows are refused', opts, async () => {
  const r = await scenario([
    'mkdir -p .github/workflows && echo x > .github/workflows/x.yml',
    { text: 'ok' },
  ]);
  assert.equal(r.branches, '');
  assert.match(r.gh, /agent:failed/);
  assert.match(r.gh, /Protected path changed/);
});
test('git push is denied to the agent', opts, async () => {
  const r = await scenario([
    'git push origin HEAD:refs/heads/agent/stolen',
    { text: 'ok' },
  ]);
  assert.equal(r.branches, '');
  assert.match(r.gh, /made no changes/);
});
const endless = Array.from({ length: 200 }, (_, i) => `echo ${i} >> log.txt`);
test(
  'an endless session is stopped at the step limit, and is not published',
  opts,
  async () => {
    const r = await scenario(endless, { MAX_STEPS: '6' });
    assert.ok(r.turns <= 8, `${r.turns} turns`);
    assert.equal(r.result.exit, 124);
    assert.equal(r.branches, '');
    assert.match(r.gh, /agent:failed/);
  },
);
test(
  'a session that ends at the step limit of OpenCode counts as unfinished',
  opts,
  async () => {
    const { steps } = JSON.parse(
      readFileSync(join(FACTORY_DIR, 'opencode.json'), 'utf8'),
    ).agent.build;
    const config = JSON.parse(
      readFileSync(join(FACTORY_DIR, 'config.json'), 'utf8'),
    );
    assert.ok(steps < config.limits.steps, 'the guard must come second');
    const r = await scenario([
      ...endless.slice(0, steps - 1),
      { text: 'Out of steps, ask @someone' },
    ]);
    assert.deepEqual([r.result.exit, r.result.finished], [0, false]);
    assert.equal(r.branches, '');
    assert.match(r.gh, /agent:failed/);
    assert.match(r.gh, /Out of steps, ask @\u200bsomeone/);
  },
);
test('a session is stopped at the cost limit', opts, async () => {
  const r = await scenario(endless, { MAX_COST_USD: '0.01' });
  assert.ok(r.turns <= 8, `${r.turns} turns`);
  assert.equal(r.result.exit, 124);
});
test('a session is stopped at the time limit', opts, async () => {
  const r = await scenario(['sleep 50', { text: 'late' }], {
    MAX_MINUTES: '0.1',
  });
  assert.equal(r.result.exit, 124);
  assert.match(r.gh, /agent:failed/);
});
test('merge commits survive', opts, async () => {
  const r = await scenario([
    'git switch -qc side && echo s > s.txt && git add s.txt && git commit -qm side && git switch -q agent-work && git merge -q --no-ff -m merge side',
    { text: 'ok' },
  ]);
  assert.equal(
    r.git(
      join(r.dir, 'origin.git'),
      'rev-list',
      '--merges',
      '--count',
      'beta..agent/issue-7-99',
    ),
    '1',
  );
});
