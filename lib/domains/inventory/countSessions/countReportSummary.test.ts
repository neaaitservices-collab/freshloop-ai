import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countReportFilterCounts,
  filterCountReviewLines,
  summarizeCountReview,
} from '@/lib/domains/inventory/countSessions/countReportSummary';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';

function line(partial: Partial<CountReviewLine> & Pick<CountReviewLine, 'id'>): CountReviewLine {
  return {
    sessionId: 's1',
    productId: partial.id,
    productName: partial.productName ?? partial.id,
    barcode: null,
    location: 'Main_Storage',
    countedQty: partial.countedQty ?? 0,
    unit: partial.unit ?? 'ea',
    countedAt: '2026-01-01T00:00:00.000Z',
    countedBy: 'u1',
    expectedQtyAtCount: partial.expectedQtyAtCount ?? 0,
    unitCostAtCount: partial.unitCostAtCount ?? 1,
    reasonCode: null,
    reasonNote: null,
    recountRequested: false,
    pendingVendorCredit: partial.pendingVendorCredit ?? false,
    varianceUnits: partial.varianceUnits ?? 0,
    varianceDollars: partial.varianceDollars ?? 0,
    needsRecount: partial.needsRecount ?? false,
    ...partial,
  };
}

test('summarizeCountReview loss gain and net', () => {
  const lines = [
    line({ id: 'a', countedQty: 8, expectedQtyAtCount: 10, unitCostAtCount: 2, varianceUnits: -2, varianceDollars: -4 }),
    line({ id: 'b', countedQty: 12, expectedQtyAtCount: 10, unitCostAtCount: 1, varianceUnits: 2, varianceDollars: 2 }),
    line({ id: 'c', pendingVendorCredit: true, varianceUnits: null, varianceDollars: null, expectedQtyAtCount: null }),
    line({ id: 'd', expectedQtyAtCount: null, varianceUnits: null, varianceDollars: null }),
  ];
  const summary = summarizeCountReview(lines);
  assert.equal(summary.lossDollars, -4);
  assert.equal(summary.gainDollars, 2);
  assert.equal(summary.netDollars, -2);
  assert.equal(summary.comparableCount, 2);
  assert.equal(summary.uncomparableCount, 2);
  assert.equal(summary.pendingCreditCount, 1);
  assert.equal(summary.countedValue, 8 * 2 + 12 * 1);
  assert.equal(summary.onHandValue, 10 * 2 + 10 * 1);
  assert.ok(Math.abs(summary.countedValue - summary.onHandValue - summary.netDollars) < 0.01);
});

test('empty list yields zeros', () => {
  const summary = summarizeCountReview([]);
  assert.equal(summary.lineCount, 0);
  assert.equal(summary.netDollars, 0);
});

test('filters and counts', () => {
  const lines = [
    line({ id: 'm', varianceUnits: 0, varianceDollars: 0 }),
    line({ id: 'v', varianceUnits: -1, varianceDollars: -1 }),
    line({ id: 'r', needsRecount: true, varianceUnits: 3, varianceDollars: 3 }),
  ];
  const counts = countReportFilterCounts(lines);
  assert.deepEqual(counts, { all: 3, variances: 2, recount: 1, matched: 1 });
  assert.equal(filterCountReviewLines(lines, 'matched').length, 1);
  assert.equal(filterCountReviewLines(lines, 'recount').length, 1);
});