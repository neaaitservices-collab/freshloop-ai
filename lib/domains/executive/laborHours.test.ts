import assert from 'node:assert/strict';
import test from 'node:test';
import {
  laborDollarsForPeriod,
  laborDollarsForWeeks,
  laborHoursEditAllowed,
  laborWeekStartError,
  mondayWeekStart,
  mondaysFallingInPeriod,
  parseLaborHours,
  type LaborWeekEntry,
} from '@/lib/domains/executive/laborHours';
import { toCents } from '@/lib/utils/money';

test('only a Toronto Monday can be saved, including the DST Sundays on either side', () => {
  assert.equal(laborWeekStartError('2026-03-09'), null);
  assert.equal(laborWeekStartError('2026-11-02'), null);
  assert.equal(laborWeekStartError('2026-03-08'), 'Labor weeks start on Monday (Toronto).');
  assert.equal(laborWeekStartError('2026-11-01'), 'Labor weeks start on Monday (Toronto).');
  assert.equal(laborWeekStartError('2026-02-31'), 'Week start must be a Toronto date (YYYY-MM-DD).');
});

test('weeks start on Monday in America/Toronto', () => {
  assert.equal(mondayWeekStart('2026-11-28'), '2026-11-23');
  assert.equal(mondayWeekStart('2026-11-23'), '2026-11-23');
  assert.equal(mondayWeekStart('2026-11-02'), '2026-11-02');
  assert.deepEqual(mondaysFallingInPeriod('2026-11-01', '2026-11-28'), [
    '2026-11-02',
    '2026-11-09',
    '2026-11-16',
    '2026-11-23',
  ]);
  assert.deepEqual(mondaysFallingInPeriod('2026-11-04', '2026-11-04'), []);
});

test('labor dollars use stored rate cents and treat a missing week as no data', () => {
  const weeks = ['2026-11-02', '2026-11-09'];
  const row = (hours: number, rateCents: number): LaborWeekEntry => ({
    weekStart: '2026-11-02',
    hoursSaved: hours,
    hourlyRateCents: rateCents,
  });
  const map = new Map<string, LaborWeekEntry>([['2026-11-02', row(2, toCents(17.6))]]);
  const missing = laborDollarsForPeriod(weeks, map);
  assert.equal(missing.status, 'missing');
  if (missing.status === 'missing') {
    assert.deepEqual(missing.missingWeeks, ['2026-11-09']);
  }
  const full = new Map<string, LaborWeekEntry>([
    ['2026-11-02', { weekStart: '2026-11-02', hoursSaved: 1, hourlyRateCents: toCents(17.6) }],
    ['2026-11-09', { weekStart: '2026-11-09', hoursSaved: 0, hourlyRateCents: toCents(17.6) }],
  ]);
  assert.deepEqual(laborDollarsForPeriod(weeks, full), { status: 'ok', hours: 1, dollars: 17.6 });
  assert.equal(parseLaborHours('').ok, false);
  assert.equal(parseLaborHours(-1).ok, false);
  assert.deepEqual(parseLaborHours(0), { ok: true, hours: 0 });
  assert.deepEqual(parseLaborHours('4.5'), { ok: true, hours: 4.5 });
  assert.equal(laborHoursEditAllowed('STORE_MANAGER'), true);
  assert.equal(laborHoursEditAllowed('ADMIN'), true);
  assert.equal(laborHoursEditAllowed('FLOOR_STAFF'), false);
});

test('laborDollarsForWeeks bridges legacy entry maps', () => {
  const weeks = ['2026-11-02', '2026-11-09'];
  const entered = laborDollarsForWeeks(weeks, { '2026-11-02': 1, '2026-11-09': 0 }, 17.6);
  assert.deepEqual(entered, { status: 'ok', hours: 1, dollars: 17.6 });
});