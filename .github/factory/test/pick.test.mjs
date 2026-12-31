import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dependencies, pick } from '../pick.mjs';

const config = JSON.parse(
  readFileSync(new URL('../config.json', import.meta.url), 'utf8'),
);
const issue = (number, labels, body = '', login = 'owner') => ({
  number,
  labels: labels.map(name => ({ name })),
  body,
  user: { login },
});
const run = (issues, extra = {}) =>
  pick({
    issues,
    openPullRequests: 0,
    config,
    canWrite: l => l === 'owner',
    labeller: () => 'owner',
    ...extra,
  });

test('reads dependencies only from their own line', () =>
  assert.deepEqual(dependencies('See #9\nDepends on: #1, #2\n'), [1, 2]));
test('takes the oldest queued issue and its tier', () =>
  assert.deepEqual(
    run([
      issue(5, ['agent:go']),
      issue(3, ['agent:go', 'tier:strong']),
      issue(1, []),
    ]),
    { issue: 3, tier: 'strong', model: config.models.strong },
  ));
test('uses the cheap tier by default, and repository overrides', () =>
  assert.equal(
    run([issue(1, ['agent:go'])], { models: { cheap: 'openrouter/x/y' } })
      .model,
    'openrouter/x/y',
  ));
test('skips issues with open dependencies', () =>
  assert.equal(
    run([
      issue(1, []),
      issue(2, ['agent:go'], 'Depends on: #1'),
      issue(3, ['agent:go'], 'Depends on: #99'),
    ]).issue,
    3,
  ));
test('skips outside authors and outside labellers', () => {
  assert.equal(run([issue(1, ['agent:go'], '', 'stranger')]).issue, null);
  assert.equal(
    run([issue(1, ['agent:go'])], { labeller: () => 'stranger' }).issue,
    null,
  );
  assert.equal(
    run([issue(1, ['agent:go'])], { labeller: () => undefined }).issue,
    null,
  );
});
test('never takes human issues', () =>
  assert.equal(run([issue(1, ['agent:go', 'human'])]).issue, null));
test('stops when too many PRs wait for review', () =>
  assert.equal(
    run([issue(1, ['agent:go'])], { openPullRequests: 3 }).issue,
    null,
  ));
test('refuses an unknown tier', () =>
  assert.equal(run([issue(1, ['agent:go', 'tier:huge'])]).issue, null));
test('an issue and a model can be chosen by hand', () => {
  const picked = run([issue(1, ['agent:go']), issue(2, [])], {
    only: 2,
    model: 'openrouter/z/z',
  });
  assert.deepEqual([picked.issue, picked.model], [2, 'openrouter/z/z']);
  assert.equal(run([issue(2, ['human'])], { only: 2 }).issue, null);
});
test('refuses a model outside OpenRouter, whose cost nobody would limit', () =>
  assert.equal(
    run([issue(1, ['agent:go'])], { model: 'anthropic/claude' }).issue,
    null,
  ));
test('the cloud and the local worker never take the same issue', () => {
  const issues = [
    issue(1, ['agent:go', 'tier:local']),
    issue(2, ['agent:go', 'tier:cheap']),
  ];
  assert.equal(run(issues).issue, 2);
  const local = run(issues, { provider: 'local/' });
  assert.deepEqual([local.issue, local.model], [1, config.models.local]);
});
