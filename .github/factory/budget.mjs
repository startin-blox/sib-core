// Decides whether a run may start and how much it may spend. When in doubt, it refuses.
// Prints JSON: { ok, reason, maxCost, spent, budget }.   Env: OPENROUTER_API_KEY, PAUSED, MONTHLY_BUDGET_USD, MAX_COST_USD
import { readFileSync } from 'node:fs';

const MIN_RUN_USD = 0.2; // below this a run would only waste money
const dollars = n => `$${n.toFixed(2)}`;

/** `key` is the `data` object of GET https://openrouter.ai/api/v1/key. */
export function checkBudget({ key, config, env = {} }) {
  const refuse = reason => ({ ok: false, reason });
  if (/^(1|true|yes|on)$/i.test(env.PAUSED ?? ''))
    return refuse('the factory is paused (FACTORY_PAUSED)');

  const budget = Number(env.MONTHLY_BUDGET_USD || config.monthlyBudgetUsd);
  const perRun = Number(env.MAX_COST_USD || config.limits.costUsd);
  if (!(budget > 0 && perRun > 0)) return refuse('a spending limit is invalid');

  if (typeof key?.usage_monthly !== 'number')
    return refuse('OpenRouter did not report the spending of this key');
  if (typeof key.limit !== 'number' || typeof key.limit_remaining !== 'number')
    return refuse('the OpenRouter key has no credit limit: set one first');
  if (['daily', 'weekly'].includes(key.limit_reset))
    return refuse(
      `the OpenRouter key limit resets ${key.limit_reset}: make it monthly`,
    );

  const spent = key.usage_monthly;
  const left = Math.min(budget - spent, key.limit_remaining);
  if (left < MIN_RUN_USD)
    return refuse(
      `the budget is used up: ${dollars(spent)} of ${dollars(budget)} spent this month, ${dollars(key.limit_remaining)} left on the key`,
    );
  return { ok: true, maxCost: Math.min(perRun, left), spent, budget };
}

if (import.meta.main) {
  const config = JSON.parse(
    readFileSync(new URL('./config.json', import.meta.url), 'utf8'),
  );
  const url = process.env.KEY_URL || 'https://openrouter.ai/api/v1/key';
  let key;
  try {
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) key = (await response.json()).data;
  } catch {
    // Reported by checkBudget as "did not report"
  }
  const result = checkBudget({ key, config, env: process.env });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
