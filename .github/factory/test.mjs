// Runs Cypress against the built dist/. Usage: test.mjs [--shard=1/4] [spec...]
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';

const args = process.argv.slice(2);
const shard = args.find(a => a.startsWith('--shard='))?.slice(8) ?? '1/1';
const [index, total] = shard.split('/').map(Number);
let specs = args.filter(a => !a.startsWith('--'));
if (specs.length === 0)
  specs = ['cypress/e2e/unit', 'cypress/e2e/e2e'].flatMap(d =>
    readdirSync(d)
      .filter(f => f.endsWith('.cy.ts'))
      .map(f => `${d}/${f}`),
  );
// Largest first, dealt in turn, so shards take a similar time.
specs = specs
  .sort((a, b) => statSync(b).size - statSync(a).size || a.localeCompare(b))
  .filter((_, i) => i % total === index - 1);
if (specs.length === 0) process.exit(0);

const server = spawn(process.execPath, ['server.js'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
const url = await new Promise((resolve, reject) => {
  server.stdout.on('data', d => {
    const m = String(d).match(/http:\/\/\S+:\d+/);
    if (m) resolve(m[0]);
  });
  server.on('exit', code => reject(new Error(`server.js exited with ${code}`)));
});
const run = spawnSync(
  'npx',
  [
    'cypress',
    'run',
    '--browser',
    'electron',
    '--spec',
    specs.join(','),
    '--config',
    `baseUrl=${url}`,
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_EXTRA_LAUNCH_ARGS: '--lang=en' },
  },
);
server.removeAllListeners('exit');
server.kill();
process.exit(run.status ?? 1);
