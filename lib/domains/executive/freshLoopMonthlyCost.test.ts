import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS,
  DEFAULT_FRESHLOOP_MONTHLY_COST_USD,
  freshLoopMonthlyCostUsd,
  isDefaultFreshLoopMonthlyCost,
} from '@/lib/domains/executive/freshLoopMonthlyCost';

test('freshLoop monthly cost defaults to $180 when unset', () => {
  assert.equal(DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS, 18_000);
  assert.equal(freshLoopMonthlyCostUsd(null), DEFAULT_FRESHLOOP_MONTHLY_COST_USD);
  assert.equal(freshLoopMonthlyCostUsd(undefined), 180);
  assert.equal(freshLoopMonthlyCostUsd(24_000), 240);
  assert.equal(isDefaultFreshLoopMonthlyCost(null), true);
  assert.equal(isDefaultFreshLoopMonthlyCost(18_000), true);
  assert.equal(isDefaultFreshLoopMonthlyCost(24_000), false);
});