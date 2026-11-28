import assert from 'node:assert/strict';
import test from 'node:test';
import { adminDashboardWindow } from '@/lib/domains/stats/adminDashboardWindow';
import { calendarDaysInclusive, torontoRange } from '@/lib/domains/stats/storeTime';
import { parseRoiPeriod, priorEqualRange, roiPeriodRange } from '@/lib/domains/executive/roiPeriod';

const NOW = new Date('2026-11-28T15:00:00.000Z');

test('30, 90, and month-to-date ranges are half-open America/Toronto days', () => {
  const thirty = roiPeriodRange('30d', NOW);
  const dashboard = adminDashboardWindow(NOW);
  assert.equal(thirty.current.from, '2026-10-30');
  assert.equal(thirty.current.to, '2026-11-28');
  assert.equal(thirty.dayCount, 30);
  assert.equal(thirty.current.startUtc.toISOString(), '2026-10-30T04:00:00.000Z');
  assert.equal(thirty.current.endUtc.toISOString(), '2026-11-29T05:00:00.000Z');
  assert.equal(thirty.current.startUtc.toISOString(), dashboard.range.startUtc.toISOString());
  assert.equal(thirty.current.endUtc.toISOString(), dashboard.range.endUtc.toISOString());
  assert.notEqual(
    thirty.current.endUtc.getTime() - thirty.current.startUtc.getTime(),
    30 * 24 * 60 * 60 * 1000
  );

  const ninety = roiPeriodRange('90d', NOW);
  assert.equal(ninety.dayCount, 90);
  assert.equal(ninety.current.endUtc.toISOString(), thirty.current.endUtc.toISOString());

  const month = roiPeriodRange('mtd', NOW);
  assert.equal(month.current.from, '2026-11-01');
  assert.equal(month.current.to, '2026-11-28');
  assert.equal(month.current.startUtc.toISOString(), torontoRange('2026-11-01', '2026-11-28').startUtc.toISOString());
  assert.equal(parseRoiPeriod('90d'), '90d');
  assert.equal(parseRoiPeriod('nope'), '30d');
});

test('the prior period is the same number of Toronto days and ends where this one starts', () => {
  const current = torontoRange('2026-11-01', '2026-11-28');
  const prior = priorEqualRange(current);
  assert.equal(prior.from, '2026-10-04');
  assert.equal(prior.to, '2026-10-31');
  assert.equal(calendarDaysInclusive(prior.from, prior.to), 28);
  assert.equal(prior.endUtc.toISOString(), current.startUtc.toISOString());

  const full = roiPeriodRange('30d', NOW);
  assert.equal(full.prior.endUtc.toISOString(), full.current.startUtc.toISOString());
  assert.equal(calendarDaysInclusive(full.prior.from, full.prior.to), 30);
});
