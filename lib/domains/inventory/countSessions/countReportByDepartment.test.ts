import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatDepartmentSummaryEmailBody,
  groupCountReviewByDepartment,
} from '@/lib/domains/inventory/countSessions/countReportByDepartment';
import { summarizeCountReview } from '@/lib/domains/inventory/countSessions/countReportSummary';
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

test('groups 3+ departments and keeps Uncategorized last', () => {
  const lines = [
    line({
      id: 'p1',
      departmentCode: 'PRODUCE',
      departmentName: 'Produce',
      departmentSortOrder: 20,
      countedQty: 4,
      expectedQtyAtCount: 5,
      unitCostAtCount: 2,
      varianceUnits: -1,
      varianceDollars: -2,
    }),
    line({
      id: 'd1',
      departmentCode: 'DAIRY',
      departmentName: 'Dairy',
      departmentSortOrder: 10,
      countedQty: 3,
      expectedQtyAtCount: 3,
      varianceUnits: 0,
      varianceDollars: 0,
    }),
    line({
      id: 'b1',
      departmentCode: 'BAKERY',
      departmentName: 'Bakery',
      departmentSortOrder: 30,
      countedQty: 8,
      expectedQtyAtCount: 6,
      unitCostAtCount: 1.5,
      varianceUnits: 2,
      varianceDollars: 3,
    }),
    line({ id: 'u1', departmentCode: '', departmentName: undefined }),
    line({ id: 'u2', departmentCode: undefined }),
    line({ id: 'u3', departmentCode: 'UNCATEGORIZED' }),
  ];

  const report = groupCountReviewByDepartment(lines);
  assert.deepEqual(
    report.groups.map((group) => group.departmentCode),
    ['DAIRY', 'PRODUCE', 'BAKERY', 'UNCATEGORIZED']
  );
  assert.equal(report.groups.at(-1)?.departmentName, 'Uncategorized');
  assert.equal(report.groups.at(-1)?.lineCount, 3);
  assert.equal(report.groups[1]?.lines[0]?.id, 'p1');
});

test('excludes pending credit and null-expected lines from dollar subtotals', () => {
  const lines = [
    line({
      id: 'ok',
      departmentCode: 'PRODUCE',
      departmentName: 'Produce',
      countedQty: 8,
      expectedQtyAtCount: 10,
      unitCostAtCount: 2,
      varianceUnits: -2,
      varianceDollars: -4,
    }),
    line({
      id: 'credit',
      departmentCode: 'PRODUCE',
      departmentName: 'Produce',
      pendingVendorCredit: true,
      expectedQtyAtCount: null,
      varianceUnits: null,
      varianceDollars: null,
    }),
    line({
      id: 'missing',
      departmentCode: 'PRODUCE',
      departmentName: 'Produce',
      expectedQtyAtCount: null,
      varianceUnits: null,
      varianceDollars: null,
    }),
  ];
  const report = groupCountReviewByDepartment(lines);
  const produce = report.groups[0];
  assert.equal(produce?.comparableCount, 1);
  assert.equal(produce?.uncomparableCount, 2);
  assert.equal(produce?.pendingCreditCount, 1);
  assert.equal(produce?.lossDollars, -4);
  assert.equal(produce?.netDollars, -4);
  assert.equal(produce?.netVarianceUnits, -2);
  assert.equal(produce?.countedValue, 16);
  assert.equal(produce?.onHandValue, 20);
});

test('store total equals sum of rounded department subtotals and reconciles with KPI net', () => {
  const lines = [
    line({
      id: 'a',
      departmentCode: 'PRODUCE',
      departmentName: 'Produce',
      departmentSortOrder: 1,
      countedQty: 1,
      expectedQtyAtCount: 2,
      unitCostAtCount: 1.115,
      varianceUnits: -1,
      varianceDollars: -1.12,
    }),
    line({
      id: 'b',
      departmentCode: 'DAIRY',
      departmentName: 'Dairy',
      departmentSortOrder: 2,
      countedQty: 3,
      expectedQtyAtCount: 2,
      unitCostAtCount: 1.115,
      varianceUnits: 1,
      varianceDollars: 1.12,
    }),
    line({
      id: 'c',
      departmentCode: 'BAKERY',
      departmentName: 'Bakery',
      departmentSortOrder: 3,
      countedQty: 4,
      expectedQtyAtCount: 4,
      unitCostAtCount: 0.335,
      varianceUnits: 0,
      varianceDollars: 0,
    }),
  ];
  const report = groupCountReviewByDepartment(lines);
  const summedNet = Number(
    report.groups.reduce((sum, group) => sum + group.netDollars, 0).toFixed(2)
  );
  assert.equal(report.storeTotal.netDollars, summedNet);
  assert.equal(
    report.storeTotal.lossDollars,
    Number(report.groups.reduce((sum, group) => sum + group.lossDollars, 0).toFixed(2))
  );
  assert.equal(
    report.storeTotal.gainDollars,
    Number(report.groups.reduce((sum, group) => sum + group.gainDollars, 0).toFixed(2))
  );
  const kpi = summarizeCountReview(lines);
  assert.ok(Math.abs(report.storeTotal.netDollars - kpi.netDollars) <= 0.01);
});

test('email summary includes Loss / Gain / Net, escaped HTML, and one Store total', () => {
  const lines = [
    line({
      id: 'a',
      productName: 'Apples <script>',
      departmentCode: 'PRODUCE',
      departmentName: 'Produce & Co',
      countedQty: 8,
      expectedQtyAtCount: 10,
      unitCostAtCount: 2,
      varianceUnits: -2,
      varianceDollars: -4,
    }),
    line({
      id: 'b',
      departmentCode: 'DAIRY',
      departmentName: 'Dairy',
      countedQty: 12,
      expectedQtyAtCount: 10,
      varianceUnits: 2,
      varianceDollars: 2,
    }),
  ];
  const departmentReport = groupCountReviewByDepartment(lines);
  const summary = summarizeCountReview(lines);
  const body = formatDepartmentSummaryEmailBody({
    storeName: 'Corner Market <Main>',
    departmentLabel: 'Full store',
    status: 'SUBMITTED',
    countDate: '2027-01-01',
    submittedByName: 'Alex <Manager>',
    submittedAt: '2027-01-01T15:00:00.000Z',
    approvedByName: null,
    approvedAt: null,
    summary,
    departmentReport,
  });

  assert.match(body.text, /Loss:/);
  assert.match(body.text, /Gain:/);
  assert.match(body.text, /Net:/);
  assert.match(body.text, /Store total/);
  assert.equal(body.text.split('Store total').length - 1, 1);
  assert.match(body.html, /Loss:/);
  assert.match(body.html, /Store total/);
  assert.match(body.html, /Corner Market &lt;Main&gt;/);
  assert.match(body.html, /Produce &amp; Co/);
  assert.match(body.html, /Alex &lt;Manager&gt;/);
  assert.doesNotMatch(body.html, /<script>/);
  assert.match(body.text, /PDF report is attached/);
});
