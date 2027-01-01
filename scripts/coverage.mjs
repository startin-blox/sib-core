// Measures which parts of src/ the specs execute, and writes docs/coverage.md.
// Usage: node scripts/coverage.mjs [--shards=4] [spec...]
//
// The specs run in coverage/work, a copy of the repository whose src/ is
// instrumented and whose dist/ is built from it: the normal test run, which
// uses src/ and dist/ as they are, never pays for the instrumentation.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import url from 'node:url';
import istanbulCoverage from 'istanbul-lib-coverage';
import { createInstrumenter } from 'istanbul-lib-instrument';

const { createCoverageMap, createFileCoverage } = istanbulCoverage;

const root = path.resolve(
  path.dirname(url.fileURLToPath(import.meta.url)),
  '..',
);
const work = path.join(root, 'coverage', 'work');
const report = path.join(root, 'docs', 'coverage.md');
const args = process.argv.slice(2);
const shards = Number(
  args.find(arg => arg.startsWith('--shards='))?.slice(9) ?? 1,
);
const dirs = ['cypress/e2e/unit', 'cypress/e2e/e2e'];
const toPosix = file => file.split(path.sep).join('/');
const sourceFiles = dir =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry =>
      entry.isDirectory()
        ? sourceFiles(path.join(dir, entry.name))
        : entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')
          ? [path.join(dir, entry.name)]
          : [],
    );

let specs = args.filter(arg => !arg.startsWith('--'));
if (specs.length === 0)
  specs = dirs.flatMap(dir =>
    fs
      .readdirSync(dir)
      .filter(file => file.endsWith('.cy.ts'))
      .map(file => `${dir}/${file}`),
  );
// Largest first, dealt in turn, so the shards take a similar time.
specs = specs.sort(
  (a, b) => fs.statSync(b).size - fs.statSync(a).size || a.localeCompare(b),
);

// 1. A copy of the repository, without what a run rebuilds or never reads.
const skipped = [
  '.git',
  'node_modules',
  'dist',
  'coverage',
  '.nyc_output',
  'cache',
];
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
for (const entry of fs.readdirSync(root))
  if (!skipped.includes(entry))
    fs.cpSync(path.join(root, entry), path.join(work, entry), {
      recursive: true,
    });
fs.symlinkSync(
  path.join(root, 'node_modules'),
  path.join(work, 'node_modules'),
  'dir',
);

// 2. Every source file is instrumented; a file the specs never load keeps the
//    empty coverage read from the instrumented source.
const instrumenter = createInstrumenter({
  esModules: true,
  parserPlugins: ['typescript', 'decorators-legacy', 'importAttributes'],
});
const map = createCoverageMap({});
for (const file of sourceFiles(path.join(root, 'src'))) {
  const name = toPosix(path.relative(root, file));
  const code = fs.readFileSync(file, 'utf8');
  try {
    fs.writeFileSync(
      path.join(work, name),
      instrumenter.instrumentSync(code, name),
    );
    map.addFileCoverage(createFileCoverage(instrumenter.lastFileCoverage()));
  } catch (error) {
    console.warn(`Not instrumented: ${name} (${error.message.split('\n')[0]})`);
  }
}

// 3. The pages of the e2e specs load dist/, so it is built from the sources.
const build = spawnSync(
  process.execPath,
  [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'],
  { cwd: work, stdio: 'inherit' },
);
if (build.status !== 0) process.exit(build.status ?? 1);

// 4. Each shard runs its specs against its own server. The support file of
//    the coverage posts what the specs execute to the collector below.
const collected = path.join(work, '.nyc_output');
fs.mkdirSync(collected, { recursive: true });
const collector = http.createServer((request, response) => {
  response.setHeader('access-control-allow-origin', '*');
  if (request.method !== 'POST') {
    response.writeHead(204).end();
    return;
  }
  let body = '';
  request.on('data', chunk => {
    body += chunk;
  });
  request.on('end', () => {
    try {
      const { id, data } = JSON.parse(body);
      fs.writeFileSync(path.join(collected, `${id}.json`), data);
    } catch {
      // A partial send is useless: the next one carries the whole window.
    }
    response.writeHead(204).end();
  });
});
await new Promise(resolve => collector.listen(0, '127.0.0.1', resolve));
const coverageUrl = `http://127.0.0.1:${collector.address().port}`;

const runShard = async list => {
  if (list.length === 0) return 0;
  const server = spawn(process.execPath, ['server.js'], {
    cwd: work,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const baseUrl = await new Promise((resolve, reject) => {
    server.stdout.on('data', data => {
      const found = String(data).match(/http:\/\/\S+:\d+/);
      if (found) resolve(found[0]);
    });
    server.on('exit', code =>
      reject(new Error(`server.js exited with ${code}`)),
    );
  });
  const status = await new Promise(resolve => {
    const child = spawn(
      'npx',
      [
        'cypress',
        'run',
        '--browser',
        'electron',
        '--spec',
        list.join(','),
        '--config',
        `baseUrl=${baseUrl},supportFile=cypress/support/coverage.js`,
        '--env',
        `coverageUrl=${coverageUrl}`,
      ],
      {
        cwd: work,
        stdio: 'inherit',
        env: { ...process.env, ELECTRON_EXTRA_LAUNCH_ARGS: '--lang=en' },
      },
    );
    child.on('exit', resolve);
  });
  server.removeAllListeners('exit');
  server.kill();
  return status ?? 1;
};

const dealt = Array.from({ length: shards }, (_, index) =>
  specs.filter((_, index2) => index2 % shards === index),
);
const statuses = await Promise.all(dealt.map(runShard));
collector.close();

// 5. The coverage of every window the specs used, one file per window.
if (fs.existsSync(collected))
  for (const file of fs.readdirSync(collected))
    map.merge(JSON.parse(fs.readFileSync(path.join(collected, file), 'utf8')));

const summaryOf = file => {
  const data = map.fileCoverageFor(file).data;
  const pair = values => [
    values.filter(value => value > 0).length,
    values.length,
  ];
  const lines = {};
  for (const [id, statement] of Object.entries(data.statementMap)) {
    const { line } = statement.start;
    lines[line] = Math.max(lines[line] ?? 0, data.s[id] ?? 0);
  }
  return {
    statements: pair(Object.values(data.s)),
    functions: pair(Object.values(data.f)),
    branches: pair(Object.values(data.b).flat()),
    lines: pair(Object.values(lines)),
  };
};
const percent = ([covered, total]) =>
  total === 0 ? '100.0' : ((covered / total) * 100).toFixed(1);
const row = (covered, total) =>
  `${covered}/${total} (${percent([covered, total])}%)`;

const files = map.files().sort();
const folders = new Map();
const add = (key, summary) => {
  const folder = folders.get(key) ?? { files: 0 };
  folder.files += 1;
  for (const [metric, [covered, total]] of Object.entries(summary)) {
    folder[metric] ??= [0, 0];
    folder[metric][0] += covered;
    folder[metric][1] += total;
  }
  folders.set(key, folder);
};
const fileSummaries = new Map();
for (const file of files) {
  const summary = summaryOf(file);
  fileSummaries.set(file, summary);
  add(path.dirname(file), summary);
}
const total = {};
for (const summary of fileSummaries.values())
  for (const metric of Object.keys(summary)) {
    total[metric] ??= [0, 0];
    total[metric][0] += summary[metric][0];
    total[metric][1] += summary[metric][1];
  }

const store = files
  .filter(file => file.startsWith('src/libs/store/'))
  .map(file => ({
    file,
    summary: fileSummaries.get(file),
    uncovered:
      fileSummaries.get(file).statements[1] -
      fileSummaries.get(file).statements[0],
  }))
  .sort((a, b) => b.uncovered - a.uncovered || a.file.localeCompare(b.file))
  .slice(0, 10);

const failed = statuses.filter(status => status !== 0).length;
const docs = [
  '# Coverage of the specs',
  '',
  'Which parts of `src/` the specs execute, and which they do not.',
  '',
  '## How to run it again',
  '',
  '```sh',
  'npm install',
  'npm run test:coverage                                  # every spec',
  'npm run test:coverage -- --shards=4                    # the same specs, in parallel',
  'npm run test:coverage -- cypress/e2e/unit/store.cy.ts  # a few specs',
  '```',
  '',
  'The script copies the repository to `coverage/work`, instruments `src/`,',
  'builds `dist/` from it, runs the specs against that copy and rewrites this',
  'file. The normal run (`npm test`, `node .factory/test.mjs`) is unchanged:',
  'nothing is instrumented outside a coverage run.',
  '',
  '## What was measured',
  '',
  `- ${specs.length} specs: the specs of \`cypress/e2e/unit\` and \`cypress/e2e/e2e\`.`,
  '- The unit specs import `src/` directly; the pages of the e2e specs load the',
  '  `dist/` build of the same instrumented `src/`.',
  '- Statements, functions and branches of every file of `src/`, in percent.',
  failed > 0
    ? `- **${failed} run(s) of the specs failed**: the numbers below are partial.`
    : '- Every run of the specs passed.',
  '',
  '| Total | Files | Statements | Functions | Branches | Lines |',
  '| --- | --- | --- | --- | --- | --- |',
  `| \`src/\` | ${files.length} | ${row(...total.statements)} | ${row(...total.functions)} | ${row(...total.branches)} | ${row(...total.lines)} |`,
  '',
  '## Result by folder',
  '',
  '| Folder | Files | Statements | Functions | Branches | Lines |',
  '| --- | --- | --- | --- | --- | --- |',
  ...[...folders.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([folder, value]) =>
        `| \`${folder}\` | ${value.files} | ${row(...value.statements)} | ${row(...value.functions)} | ${row(...value.branches)} | ${row(...value.lines)} |`,
    ),
  '',
  '## The ten largest uncovered areas of `src/libs/store/`',
  '',
  'The files with the most statements the specs never execute, and the',
  'functions of these files that are never called.',
  '',
  '| File | Uncovered statements | Statements | Functions | Lines |',
  '| --- | --- | --- | --- | --- |',
  ...store.map(
    ({ file, summary, uncovered }) =>
      `| \`${file}\` | ${uncovered} | ${row(...summary.statements)} | ${row(...summary.functions)} | ${row(...summary.lines)} |`,
  ),
  '',
  ...store.flatMap(({ file }) => {
    const data = map.fileCoverageFor(file).data;
    const never = Object.entries(data.fnMap)
      .filter(([id]) => (data.f[id] ?? 0) === 0)
      .map(([, fn]) => fn)
      .sort((a, b) => a.loc.start.line - b.loc.start.line)
      .map(fn => `\`${fn.name || '(anonymous)'}\` (line ${fn.loc.start.line})`);
    return [
      `### \`${file}\``,
      '',
      never.length === 0
        ? 'Every function is called; the uncovered statements are inside them.'
        : `Never called: ${never.join(', ')}.`,
      '',
    ];
  }),
].join('\n');
fs.writeFileSync(report, `${docs}\n`);
console.log(`Coverage of ${files.length} files written to docs/coverage.md`);
process.exit(failed > 0 ? 1 : 0);
