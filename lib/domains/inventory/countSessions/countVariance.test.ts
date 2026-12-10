import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCountReviewLines,
  shouldRequestRecount,
} from '@/lib/domains/inventory/countSessions/countVariance';
import type { CountLineView } from '@/lib/domains/inventory/countSessions/countSessionTypes';

const baseLine = (overrides: Partial<CountLineView>): CountLineView => ({
  id: 'line',
  sessionId: 'session',
  productId: 'prod',
  productName: 'Apples',
  barcode: null,
  location: 'Main_Storage',
  countedQty: 9,
  unit: 'units',
  countedAt: new Date().toISOString(),
  countedBy: 'staff',
  expectedQtyAtCount: 10,
  unitCostAtCount: 2,
  reasonCode: null,
  reasonNote: null,
  recountRequested: false,
  pendingVendorCredit: false,
  ...overrides,
});

test('shouldRequestRecount uses percent and CAD thresholds', () => {
  assert.equal(
    shouldRequestRecount({
      varianceUnits: -1,
      varianceDollars: -24,
      expectedQty: 10,
      thresholdPct: 10,
      thresholdCad: 25,
    }),
    false
  );
  assert.equal(
    shouldRequestRecount({
      varianceUnits: -1,
      varianceDollars: -25,
      expectedQty: 10,
      thresholdPct: 10,
      thresholdCad: 25,
    }),
    false
  );
  assert.equal(
    shouldRequestRecount({
      varianceUnits: -1,
      varianceDollars: -25.01,
      expectedQty: 10,
      thresholdPct: 10,
      thresholdCad: 25,
    }),
    true
  );
  assert.equal(
    shouldRequestRecount({
      varianceUnits: -1.1,
      varianceDollars: -2,
      expectedQty: 10,
      thresholdPct: 10,
      thresholdCad: 25,
    }),
    true
  );
});

test('buildCountReviewLines sorts by absolute dollar variance', () => {
  const lines = buildCountReviewLines(
    [
      baseLine({ id: 'a', countedQty: 9, expectedQtyAtCount: 10, unitCostAtCount: 1 }),
      baseLine({ id: 'b', countedQty: 5, expectedQtyAtCount: 10, unitCostAtCount: 5 }),
    ],
    { thresholdPct: 10, thresholdCad: 25 }
  );
  assert.equal(lines[0]?.id, 'b');
});