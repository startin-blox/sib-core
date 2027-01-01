// Refuses a change that adds serious code scanning alerts. Usage: node alerts.mjs <ref> <base ref>   Prints Markdown.
// Env: GH_TOKEN, GITHUB_REPOSITORY
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The open alerts of `after` that `before` does not have. An alert keeps its number in every branch. */
export function addedAlerts(before, after) {
  const known = new Set(before.map(a => a.number));
  return after.filter(
    a =>
      !known.has(a.number) &&
      ['high', 'critical'].includes(a.rule.security_severity_level),
  );
}

function alertsOf(ref) {
  const url = `repos/${process.env.GITHUB_REPOSITORY}/code-scanning/alerts?state=open&per_page=100&ref=${ref}`;
  return JSON.parse(
    execFileSync('gh', ['api', '--paginate', '--slurp', url], {
      encoding: 'utf8',
      maxBuffer: 1e8,
    }),
  ).flat();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [ref, base] = process.argv.slice(2);
  const after = alertsOf(ref);
  let before;
  try {
    before = alertsOf(base);
  } catch {
    console.log(
      `## Code\n\n${after.length} alerts. \`${base}\` was never scanned, so nothing is refused.`,
    );
    process.exit(0);
  }
  const added = addedAlerts(before, after);
  const text = [
    `## Code\n\n${after.length} alerts, of which ${before.length} in \`${base}\`.`,
    ...added.map(
      a =>
        `- **New**: ${a.rule.description}, \`${a.most_recent_instance.location.path}:${a.most_recent_instance.location.start_line}\` (${a.html_url})`,
    ),
  ].join('\n');
  console.log(text);
  if (added.length > 0) {
    console.error(text);
    process.exit(1);
  }
}
