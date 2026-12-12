import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeSyncSince,
  POS_INITIAL_SYNC_WINDOW_MS,
  POS_SYNC_LOOKBACK_MS,
} from '@/lib/domains/pos/syncWindow';

test('computeSyncSince uses initial window when lastSyncedAt is null', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const since = computeSyncSince({ lastSyncedAt: null, now });
  assert.equal(since.toISOString(), new Date(now.getTime() - POS_INITIAL_SYNC_WINDOW_MS).toISOString());
});

test('computeSyncSince subtracts default lookback from lastSyncedAt', () => {
  const lastSyncedAt = new Date('2026-06-15T12:00:00Z');
  const since = computeSyncSince({ lastSyncedAt, now: new Date('2026-06-16T12:00:00Z') });
  assert.equal(since.toISOString(), new Date(lastSyncedAt.getTime() - POS_SYNC_LOOKBACK_MS).toISOString());
});

test('computeSyncSince accepts a custom lookback', () => {
  const lastSyncedAt = new Date('2026-06-15T12:00:00Z');
  const lookbackMs = 6 * 3600 * 1000;
  const since = computeSyncSince({ lastSyncedAt, now: lastSyncedAt, lookbackMs });
  assert.equal(since.toISOString(), new Date(lastSyncedAt.getTime() - lookbackMs).toISOString());
});