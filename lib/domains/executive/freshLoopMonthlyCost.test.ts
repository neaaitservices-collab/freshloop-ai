import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS,
  DEFAULT_FRESHLOOP_MONTHLY_COST_USD,
  freshLoopMonthlyCostUsd,
  isDefaultFreshLoopMonthlyCost,
} from '@/lib/domains/executive/freshLoopMonthlyCost';
import { paybackLabel } from '@/lib/domains/executive/freshLoopMoney';
import { recentLaborWeekStarts } from '@/lib/domains/executive/storeLaborWeeks';
import { torontoWeekdayIndex } from '@/lib/domains/stats/storeTime';

test('payback uses stored cents or the $180 CAD default', () => {
  assert.equal(freshLoopMonthlyCostUsd(null), 180);
  assert.equal(paybackLabel(90, freshLoopMonthlyCostUsd(null)), '2.0 months');
  assert.equal(paybackLabel(90, freshLoopMonthlyCostUsd(undefined)), '2.0 months');
  assert.equal(paybackLabel(90, freshLoopMonthlyCostUsd(24_000)), '2.7 months');
});

test('every listed labor week is a Toronto Monday, including the open week around DST', () => {
  const spring = recentLaborWeekStarts(new Date('2026-03-10T15:00:00.000Z'), 4);
  assert.equal(spring.at(-1), '2026-03-09');
  const fall = recentLaborWeekStarts(new Date('2026-11-02T16:00:00.000Z'), 3);
  assert.equal(fall.at(-1), '2026-11-02');
  for (const week of [...spring, ...fall]) {
    assert.equal(torontoWeekdayIndex(week), 1);
  }
});

test('overview no longer surfaces FreshLoop monthly cost entry points', () => {
  const settings = readFileSync('app/admin/settings/page.tsx', 'utf8');
  const overview = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.equal(settings.includes('FreshloopCostPanel'), false);
  assert.equal(overview.includes('FreshloopCostPanel'), false);
  assert.equal(overview.includes('Payback'), false);
  assert.equal(overview.includes('Money saved'), false);
});

test('freshLoop monthly cost defaults to $180 when unset', () => {
  assert.equal(DEFAULT_FRESHLOOP_MONTHLY_COST_CENTS, 18_000);
  assert.equal(freshLoopMonthlyCostUsd(null), DEFAULT_FRESHLOOP_MONTHLY_COST_USD);
  assert.equal(freshLoopMonthlyCostUsd(undefined), 180);
  assert.equal(freshLoopMonthlyCostUsd(24_000), 240);
  assert.equal(isDefaultFreshLoopMonthlyCost(null), true);
  assert.equal(isDefaultFreshLoopMonthlyCost(18_000), true);
  assert.equal(isDefaultFreshLoopMonthlyCost(24_000), false);
});