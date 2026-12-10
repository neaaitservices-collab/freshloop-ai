import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isCycleCountDue,
  WEEKLY_CYCLE_COUNT_CALENDAR_DAYS,
} from '@/lib/domains/inventory/countSessions/cycleCountDue';
import { addCalendarDays } from '@/lib/domains/stats/storeTime';

test('weekly cycle due uses Toronto calendar days', () => {
  const last = new Date('2026-06-01T16:00:00.000Z');
  const lastYmd = '2026-06-01';
  assert.equal(
    isCycleCountDue(last, WEEKLY_CYCLE_COUNT_CALENDAR_DAYS, addCalendarDays(lastYmd, 6)),
    false
  );
  assert.equal(
    isCycleCountDue(last, WEEKLY_CYCLE_COUNT_CALENDAR_DAYS, addCalendarDays(lastYmd, 7)),
    true
  );
});