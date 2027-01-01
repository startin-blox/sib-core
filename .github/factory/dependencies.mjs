// Refuses the dependencies a change adds when they are known to be unsafe, run a script at install, or come from elsewhere.
// Usage: node dependencies.mjs <package-lock.json before> <package-lock.json after>   Prints Markdown.
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCES = [
  'https://registry.npmjs.org/',
  'https://cdn.startinblox.com/semantizer/',
];

/** The packages that are new, or changed, in a lockfile: [name, entry] */
function added(before, after) {
  return Object.entries(after.packages).filter(([path, entry]) => {
    const old = before.packages[path];
    return (
      path !== '' &&
      !entry.link &&
      (old?.version !== entry.version ||
        old?.resolved !== entry.resolved ||
        old?.integrity !== entry.integrity)
    );
  });
}

/** What is wrong with the packages a change adds, apart from their known vulnerabilities. */
export function packageProblems(before, after) {
  const problems = [];
  for (const [path, entry] of added(before, after)) {
    const name = entry.name ?? path.split('node_modules/').pop();
    const label = `\`${name}@${entry.version}\``;
    const resolved = entry.resolved ?? '';
    // A package inside the archive of another one has neither address nor checksum
    if (entry.inBundle) continue;
    if (!SOURCES.some(source => resolved.startsWith(source)))
      problems.push(
        `${label} comes from \`${resolved || 'an unknown place'}\``,
      );
    else if (
      resolved.startsWith(SOURCES[0]) &&
      !resolved.startsWith(`${SOURCES[0]}${name}/-/`)
    )
      problems.push(`${label} is in fact \`${resolved}\``);
    if (!entry.integrity) problems.push(`${label} has no checksum`);
    if (entry.hasInstallScript && !before.packages[path]?.hasInstallScript)
      problems.push(`${label} runs a script when it is installed`);
  }
  return [...new Set(problems)];
}

/** The advisories of an `npm audit --json` report, by address */
export function advisories(report) {
  if (!report.vulnerabilities)
    throw new Error(`npm audit failed: ${report.message ?? 'no report'}`);
  const found = new Map();
  for (const { via } of Object.values(report.vulnerabilities))
    for (const a of via)
      if (typeof a === 'object')
        found.set(`${a.url} ${a.name}`, {
          name: a.name,
          severity: a.severity,
          title: a.title,
          url: a.url,
        });
  return found;
}

const serious = a => a.severity === 'high' || a.severity === 'critical';

/** The serious advisories that only the second report has */
export function newAdvisories(before, after) {
  const known = advisories(before);
  return [...advisories(after)]
    .filter(([key, a]) => serious(a) && !known.has(key))
    .map(([, a]) => a);
}

function audit(lock) {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  copyFileSync(lock, join(dir, 'package-lock.json'));
  // npm needs a package.json, and the lockfile holds what it must contain
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(JSON.parse(readFileSync(lock, 'utf8')).packages['']),
  );
  return new Promise((resolve, reject) => {
    // It exits with 1 when it finds something
    execFile(
      'npm',
      ['audit', '--json', '--package-lock-only'],
      { cwd: dir, maxBuffer: 1e8 },
      (error, stdout) => {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(error ?? new Error('npm audit gave no report'));
        }
      },
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2, 4);
  const [before, after] = files.map(f => JSON.parse(readFileSync(f, 'utf8')));
  const [auditBefore, auditAfter] = await Promise.all(files.map(audit));
  const fresh = newAdvisories(auditBefore, auditAfter);
  const problems = [
    ...packageProblems(before, after),
    ...fresh.map(a => `\`${a.name}\`, ${a.severity}: [${a.title}](${a.url})`),
  ];
  const all = [...advisories(auditAfter).values()].filter(serious);
  const text = [
    '## Dependencies',
    '',
    `${added(before, after).length} packages added or changed. Serious advisories: ${all.length} in total, ${fresh.length} added by this change.`,
    '',
    problems.length > 0
      ? `**Refused**, this change adds:\n${problems.map(p => `- ${p}`).join('\n')}`
      : 'This change adds no known problem.',
  ].join('\n');
  console.log(text);
  if (problems.length > 0) {
    console.error(text);
    process.exit(1);
  }
}
