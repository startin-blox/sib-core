import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBudget } from '../budget.mjs';

const config = { monthlyBudgetUsd: 80, limits: { costUsd: 3 } };
const key = {
  usage_monthly: 10,
  limit: 80,
  limit_remaining: 70,
  limit_reset: 'monthly',
};
const check = (changes = {}, env = {}) =>
  checkBudget({ key: { ...key, ...changes }, config, env });

test('a normal run may spend the per-run limit', () =>
  assert.equal(check().maxCost, 3));
test('a run near the end of the budget only gets what is left', () => {
  assert.equal(check({ usage_monthly: 79 }).maxCost, 1);
  assert.equal(check({ limit_remaining: 0.5 }).maxCost, 0.5);
});
test('nothing starts once the budget or the key is used up', () => {
  assert.equal(check({ usage_monthly: 80 }).ok, false);
  assert.equal(check({ usage_monthly: 95 }).ok, false);
  assert.equal(check({ limit_remaining: 0 }).ok, false);
});
test('a key without a limit, or with a short reset, is refused', () => {
  assert.equal(check({ limit: null, limit_remaining: null }).ok, false);
  assert.equal(check({ limit_reset: 'daily' }).ok, false);
  assert.equal(check({ limit_reset: 'weekly' }).ok, false);
  assert.equal(check({ limit_reset: null }).ok, true);
});
test('nothing starts when OpenRouter does not answer', () =>
  assert.equal(checkBudget({ key: undefined, config }).ok, false));
test('the factory can be paused', () =>
  assert.equal(check({}, { PAUSED: 'true' }).ok, false));
test('limits can be changed without a commit, and bad values are refused', () => {
  assert.equal(check({}, { MAX_COST_USD: '0.5' }).maxCost, 0.5);
  assert.equal(check({}, { MONTHLY_BUDGET_USD: '10' }).ok, false);
  assert.equal(check({}, { MONTHLY_BUDGET_USD: 'lots' }).ok, false);
});
