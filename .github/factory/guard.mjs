// Runs the agent and stops it at a hard limit. OpenCode's own `steps` setting is only a request to the model.
// Usage: guard.mjs <events file> <command...>   Env: MAX_STEPS, MAX_COST_USD, MAX_MINUTES
import { spawn } from 'node:child_process';
import { createWriteStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { limits } = JSON.parse(
  readFileSync(new URL('./config.json', import.meta.url), 'utf8'),
);
const max = {
  steps: Number(process.env.MAX_STEPS || limits.steps),
  cost: Number(process.env.MAX_COST_USD || limits.costUsd),
  minutes: Number(process.env.MAX_MINUTES || limits.minutes),
};
// Models that cost nothing: OpenRouter's free ones, and those on our own GPU.
const free = /:free$|^local\//.test(process.env.MODEL ?? '');
const [file, command, ...args] = process.argv.slice(2);
const events = createWriteStream(file);
// Its own process group, so that stopping it also stops the commands it started.
const child = spawn(command, args, {
  stdio: ['inherit', 'pipe', 'inherit'],
  detached: true,
});
let steps = 0;
let cost = 0;
let stopped = false;

function signalGroup(signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Already gone
  }
}

function stop(reason) {
  if (stopped) return;
  stopped = true;
  console.error(`Guard: stopped, ${reason}`);
  signalGroup('SIGTERM');
  setTimeout(signalGroup, 5000, 'SIGKILL').unref();
}

const timer = setTimeout(
  () => stop(`${max.minutes} minutes reached`),
  max.minutes * 60_000,
);
createInterface({ input: child.stdout }).on('line', line => {
  events.write(`${line}\n`);
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return;
  }
  if (event.type !== 'step_finish') return;
  steps += 1;
  cost += event.part?.cost ?? 0;
  if (steps >= max.steps) stop(`${steps} steps reached`);
  else if (steps >= 5 && cost === 0 && !free)
    stop('the cost of this model is unknown');
  else if (cost >= max.cost) stop(`cost of $${cost.toFixed(2)} reached`);
});
child.on('close', code => {
  clearTimeout(timer);
  events.end(() => process.exit(stopped ? 124 : (code ?? 1)));
});
