import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  datetimeLocalToSalesSyncFromIso,
  roundTripSalesSyncFromIso,
  salesSyncFromToDatetimeLocal,
} from '@/lib/domains/pos/salesSyncFromLocal';

describe('salesSyncFromLocal', () => {
  test('round-trips Toronto wall time through datetime-local', () => {
    const iso = '2026-06-15T18:30:00.000Z';
    const local = salesSyncFromToDatetimeLocal(iso);
    assert.match(local, /^2026-06-15T\d{2}:\d{2}$/);
    assert.equal(roundTripSalesSyncFromIso(iso), iso);
  });

  test('parses datetime-local as Toronto', () => {
    const parsed = datetimeLocalToSalesSyncFromIso('2026-01-10T09:15');
    assert.equal(new Date(parsed).toISOString(), parsed);
    const back = salesSyncFromToDatetimeLocal(parsed);
    assert.equal(back, '2026-01-10T09:15');
  });
});