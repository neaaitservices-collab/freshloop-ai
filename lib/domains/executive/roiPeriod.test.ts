import assert from 'node:assert/strict';
import test from 'node:test';
import { adminDashboardWindow } from '@/lib/domains/stats/adminDashboardWindow';
import { addCalendarDays, calendarDaysInclusive, torontoRange, torontoYmd } from '@/lib/domains/stats/storeTime';
import { parseRoiPeriod, priorEqualRange, roiPeriodRange } from '@/lib/domains/executive/roiPeriod';

const NOW = new Date('2026-11-28T15:00:00.000Z');

test('30, 90, and month-to-date ranges end on the last full Toronto day', () => {
  const thirty = roiPeriodRange('30d', NOW);
  const dashboard = adminDashboardWindow(NOW);
  assert.equal(torontoYmd(NOW), '2026-11-28');
  assert.equal(dashboard.range.to, '2026-11-28');
  assert.equal(thirty.current.from, '2026-10-29');
  assert.equal(thirty.current.to, '2026-11-27');
  assert.equal(thirty.dayCount, 30);
  assert.equal(thirty.current.startUtc.toISOString(), '2026-10-29T04:00:00.000Z');
  assert.equal(thirty.current.endUtc.toISOString(), '2026-11-28T05:00:00.000Z');
  assert.ok(thirty.current.endUtc.getTime() <= NOW.getTime());
  assert.notEqual(
    thirty.current.endUtc.getTime() - thirty.current.startUtc.getTime(),
    30 * 24 * 60 * 60 * 1000
  );
  assert.equal(
    thirty.current.endUtc.getTime() - thirty.current.startUtc.getTime(),
    30 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000
  );

  const ninety = roiPeriodRange('90d', NOW);
  assert.equal(ninety.dayCount, 90);
  assert.equal(ninety.current.to, '2026-11-27');
  assert.equal(ninety.current.from, addCalendarDays('2026-11-27', -89));
  assert.equal(ninety.current.endUtc.toISOString(), thirty.current.endUtc.toISOString());
  assert.notEqual(
    ninety.current.endUtc.getTime() - ninety.current.startUtc.getTime(),
    90 * 24 * 60 * 60 * 1000
  );

  const month = roiPeriodRange('mtd', NOW);
  assert.equal(month.current.from, '2026-11-01');
  assert.equal(month.current.to, '2026-11-27');
  assert.equal(month.dayCount, 27);
  assert.equal(month.current.startUtc.toISOString(), '2026-11-01T04:00:00.000Z');
  assert.equal(month.current.endUtc.toISOString(), '2026-11-28T05:00:00.000Z');
  assert.equal(parseRoiPeriod('90d'), '90d');
  assert.equal(parseRoiPeriod('nope'), '30d');
});

test('the prior period is the same number of full Toronto days and ends where this one starts', () => {
  const current = torontoRange('2026-11-01', '2026-11-27');
  const prior = priorEqualRange(current);
  assert.equal(prior.from, '2026-10-05');
  assert.equal(prior.to, '2026-10-31');
  assert.equal(calendarDaysInclusive(prior.from, prior.to), 27);
  assert.equal(prior.endUtc.toISOString(), current.startUtc.toISOString());

  const full = roiPeriodRange('30d', NOW);
  assert.equal(full.prior.endUtc.toISOString(), full.current.startUtc.toISOString());
  assert.equal(calendarDaysInclusive(full.prior.from, full.prior.to), 30);

  const month = roiPeriodRange('mtd', NOW);
  assert.equal(calendarDaysInclusive(month.prior.from, month.prior.to), month.dayCount);
  assert.equal(month.prior.endUtc.toISOString(), month.current.startUtc.toISOString());
});

test('daylight-saving transitions stay on Toronto calendar dates', () => {
  const spring = roiPeriodRange('30d', new Date('2026-03-10T15:00:00.000Z'));
  assert.equal(spring.current.from, '2026-02-08');
  assert.equal(spring.current.to, '2026-03-09');
  assert.equal(spring.current.startUtc.toISOString(), '2026-02-08T05:00:00.000Z');
  assert.equal(spring.current.endUtc.toISOString(), '2026-03-10T04:00:00.000Z');
  assert.equal(
    spring.current.endUtc.getTime() - spring.current.startUtc.getTime(),
    30 * 24 * 60 * 60 * 1000 - 60 * 60 * 1000
  );

  const winter = roiPeriodRange('30d', new Date('2026-01-20T17:00:00.000Z'));
  assert.equal(winter.current.startUtc.toISOString(), '2025-12-21T05:00:00.000Z');
  assert.equal(winter.current.endUtc.toISOString(), '2026-01-20T05:00:00.000Z');
  assert.equal(
    winter.current.endUtc.getTime() - winter.current.startUtc.getTime(),
    30 * 24 * 60 * 60 * 1000
  );
});

test('month-to-date is empty until the first Toronto day of the month has ended', () => {
  const first = roiPeriodRange('mtd', new Date('2026-12-01T15:00:00.000Z'));
  assert.equal(first.dayCount, 0);
  assert.equal(first.current.startUtc.toISOString(), '2026-12-01T05:00:00.000Z');
  assert.equal(first.current.endUtc.toISOString(), first.current.startUtc.toISOString());
  assert.equal(first.prior.endUtc.toISOString(), first.current.endUtc.toISOString());
});
