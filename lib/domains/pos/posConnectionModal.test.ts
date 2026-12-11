import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatPosSyncFailedSummary } from '@/lib/domains/pos/posSyncFailedSummary';

test('formatPosSyncFailedSummary includes count and first reasons', () => {
  const text = formatPosSyncFailedSummary([
    { externalOrderId: 'o1', externalLineId: 'line-a', message: 'Insufficient stock' },
    { externalOrderId: 'o2', externalLineId: 'line-b', message: 'Product not found.' },
  ]);
  assert.ok(text);
  assert.match(text!, /2 line\(s\) failed/);
  assert.match(text!, /line-a: Insufficient stock/);
});

test('PosConnectionModal surfaces manual sync failures to the user', () => {
  const modal = readFileSync('components/features/admin/PosConnectionModal.tsx', 'utf8');
  assert.match(modal, /formatPosSyncFailedSummary/);
  assert.match(modal, /syncFailedSummary/);
  assert.match(modal, /role="alert"/);
  assert.match(modal, /json\.failed/);
});