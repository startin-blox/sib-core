// Picks the next issue for the agent. Prints JSON: { issue, tier, model } or { issue: null, reason }.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const dependencies = body =>
  [...(body || '').matchAll(/^Depends on:(.*)$/gim)].flatMap(m =>
    [...m[1].matchAll(/#(\d+)/g)].map(n => Number(n[1])),
  );

const names = issue => issue.labels.map(l => l.name ?? l);

/** Pure selection logic. `canWrite(login)` and `labeller(number)` are injected. */
export function pick({
  issues,
  openPullRequests,
  config,
  models = {},
  canWrite,
  labeller,
  only, // issue number asked for by hand; the person who asked replaces the labeller
  model: forcedModel,
  provider = 'openrouter/', // the local worker passes 'local/'
}) {
  const { labels } = config;
  if (openPullRequests >= config.maxOpenPullRequests)
    return {
      issue: null,
      reason: `${openPullRequests} agent PRs are waiting for review`,
    };
  const open = new Set(issues.map(i => i.number));
  const skipped = [];
  const queue = issues
    .filter(
      i =>
        (only ? i.number === only : names(i).includes(labels.go)) &&
        !names(i).includes(labels.human),
    )
    .sort((a, b) => a.number - b.number);
  for (const issue of queue) {
    const blocked = dependencies(issue.body).filter(n => open.has(n));
    if (blocked.length > 0) {
      skipped.push(
        `#${issue.number} waits for ${blocked.map(n => `#${n}`).join(', ')}`,
      );
      continue;
    }
    // Both the text and the go-ahead must come from people with write access.
    const people = [issue.user.login, labeller(issue.number)];
    if (!people.every(p => p && canWrite(p))) {
      skipped.push(
        `#${issue.number} was not written and labelled by someone with write access`,
      );
      continue;
    }
    const tier =
      names(issue)
        .find(n => n.startsWith('tier:'))
        ?.slice(5) ?? config.defaultTier;
    const model = forcedModel || models[tier] || config.models[tier];
    // The cloud budget is enforced through OpenRouter, so the cloud takes no other provider.
    // This also keeps the cloud and the local worker away from each other's issues.
    if (!model?.startsWith(provider)) {
      skipped.push(
        `#${issue.number} has no usable model: tier "${tier}", model "${model}"`,
      );
      continue;
    }
    return { issue: issue.number, tier, model };
  }
  return { issue: null, reason: skipped.join('; ') || 'the queue is empty' };
}

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY;
  const api = path =>
    JSON.parse(
      execFileSync('gh', ['api', '--paginate', '--slurp', path], {
        encoding: 'utf8',
        maxBuffer: 1e8,
      }),
    ).flat();
  const config = JSON.parse(
    readFileSync(new URL('./config.json', import.meta.url), 'utf8'),
  );
  const canWrite = login => {
    try {
      const [p] = api(`repos/${repo}/collaborators/${login}/permission`);
      return ['admin', 'write'].includes(p.permission);
    } catch {
      return false;
    }
  };
  const only = Number(process.env.ONLY_ISSUE) || undefined;
  const labeller = number =>
    only
      ? process.env.GITHUB_ACTOR
      : api(`repos/${repo}/issues/${number}/events`)
          .filter(
            e => e.event === 'labeled' && e.label.name === config.labels.go,
          )
          .at(-1)?.actor?.login;
  const issues = api(`repos/${repo}/issues?state=open&per_page=100`).filter(
    i => !i.pull_request,
  );
  const openPullRequests = api(
    `repos/${repo}/pulls?state=open&per_page=100`,
  ).filter(
    p => p.head.repo?.full_name === repo && p.head.ref.startsWith('agent/'),
  ).length;
  const models = {
    cheap: process.env.MODEL_CHEAP,
    standard: process.env.MODEL_STANDARD,
    strong: process.env.MODEL_STRONG,
  };
  const model = process.env.FORCED_MODEL;
  const choice = pick({
    issues,
    openPullRequests,
    config,
    models,
    canWrite,
    labeller,
    only,
    model,
    provider: process.env.PROVIDER || undefined,
  });
  process.stdout.write(`${JSON.stringify(choice)}\n`);
}
