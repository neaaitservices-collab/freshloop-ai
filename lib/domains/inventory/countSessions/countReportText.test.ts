import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countReportDateLabel,
  countReportLineEntry,
  countReportSubject,
  formatCountDepartmentLabel,
} from '@/lib/domains/inventory/countSessions/countReportText';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';

test('formatCountDepartmentLabel', () => {
  assert.equal(formatCountDepartmentLabel('PRODUCE'), 'Produce');
  assert.equal(formatCountDepartmentLabel('DELI_PREP'), 'Deli Prep');
  assert.equal(formatCountDepartmentLabel(null), null);
});

test('countReportDateLabel uses Toronto calendar day', () => {
  assert.equal(countReportDateLabel('2025-12-31T23:30:00-05:00'), '2025-12-31');
  assert.equal(countReportDateLabel(''), '');
});

test('countReportSubject', () => {
  assert.equal(
    countReportSubject({ departmentLabel: 'Produce', scopeLabel: null, isoDate: '2026-03-01' }),
    'Physical Count Report - Produce - 2026-03-01'
  );
});

test('countReportLineEntry formatting', () => {
  const base: CountReviewLine = {
    id: '1',
    sessionId: 's',
    productId: 'p',
    productName: 'BLOOD ORANGE JUICE EXTRA LONG NAME',
    barcode: null,
    location: 'Retail_Floor',
    countedQty: 4,
    unit: 'ea',
    countedAt: '2026-01-01T00:00:00.000Z',
    countedBy: 'u',
    expectedQtyAtCount: 5,
    unitCostAtCount: 2,
    reasonCode: null,
    reasonNote: null,
    recountRequested: false,
    pendingVendorCredit: false,
    varianceUnits: -1,
    varianceDollars: -2,
    needsRecount: false,
  };
  assert.match(countReportLineEntry(base), /BLOOD ORANGE JUICE EXTRA LONG NAME/);
  assert.match(countReportLineEntry({ ...base, varianceUnits: 2, varianceDollars: 4 }), /\+/);
  assert.match(
    countReportLineEntry({ ...base, pendingVendorCredit: true, varianceUnits: null, varianceDollars: null }),
    /pending credit/
  );
});