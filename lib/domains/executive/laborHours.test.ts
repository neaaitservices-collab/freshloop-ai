import assert from 'node:assert/strict';
import test from 'node:test';
import {
  laborDollarsForWeeks,
  laborHoursEditAllowed,
  mondayWeekStart,
  mondaysFallingInPeriod,
  parseLaborHours,
} from '@/lib/domains/executive/laborHours';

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

test('labor dollars use the store rate and treat a missing week as no data', () => {
  const weeks = ['2026-11-02', '2026-11-09'];
  const missing = laborDollarsForWeeks(weeks, { '2026-11-02': 2 }, 17.6);
  assert.equal(missing.status, 'missing');
  if (missing.status === 'missing') {
    assert.deepEqual(missing.missingWeeks, ['2026-11-09']);
    assert.equal('dollars' in missing, false);
  }
  const entered = laborDollarsForWeeks(weeks, { '2026-11-02': 1, '2026-11-09': 0 }, 17.6);
  assert.deepEqual(entered, { status: 'ok', hours: 1, dollars: 17.6 });
  assert.equal(parseLaborHours('').ok, false);
  assert.equal(parseLaborHours(-1).ok, false);
  assert.deepEqual(parseLaborHours(0), { ok: true, hours: 0 });
  assert.deepEqual(parseLaborHours('4.5'), { ok: true, hours: 4.5 });
  assert.equal(laborHoursEditAllowed('STORE_MANAGER'), true);
  assert.equal(laborHoursEditAllowed('ADMIN'), true);
  assert.equal(laborHoursEditAllowed('FLOOR_STAFF'), false);
});
