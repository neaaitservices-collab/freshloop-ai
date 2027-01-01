import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { groupCountReviewByDepartment } from '@/lib/domains/inventory/countSessions/countReportByDepartment';
import type { CountReportData } from '@/lib/domains/inventory/countSessions/countReportData';
import {
  COUNT_REPORT_PDF_LINE_CAP,
  COUNT_REPORT_PDF_MAX_BYTES,
  assertCountReportPdfSize,
  buildCountReportPdf,
  capCountReportPdfLines,
  countReportPdfFilename,
} from '@/lib/domains/inventory/countSessions/countReportPdf';
import { extractTextFromPriceListPdf } from '@/lib/domains/suppliers/priceListPdf';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { summarizeCountReview } from '@/lib/domains/inventory/countSessions/countReportSummary';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';

function line(partial: Partial<CountReviewLine> & Pick<CountReviewLine, 'id'>): CountReviewLine {
  return {
    sessionId: 's1',
    productId: partial.id,
    productName: partial.productName ?? `Item ${partial.id}`,
    barcode: null,
    location: 'Retail_Floor',
    countedQty: partial.countedQty ?? 4,
    unit: 'ea',
    countedAt: '2027-01-01T00:00:00.000Z',
    countedBy: 'u1',
    expectedQtyAtCount: partial.expectedQtyAtCount ?? 5,
    unitCostAtCount: partial.unitCostAtCount ?? 2,
    reasonCode: null,
    reasonNote: null,
    recountRequested: false,
    pendingVendorCredit: partial.pendingVendorCredit ?? false,
    varianceUnits: partial.varianceUnits ?? -1,
    varianceDollars: partial.varianceDollars ?? -2,
    needsRecount: false,
    departmentCode: partial.departmentCode ?? 'PRODUCE',
    departmentName: partial.departmentName ?? 'Produce',
    departmentSortOrder: partial.departmentSortOrder ?? 10,
    ...partial,
  };
}

function reportData(lines: CountReviewLine[], scopeLocation: CountReportData['session']['scopeLocation']): CountReportData {
  return {
    session: {
      id: 'sess-1',
      storeId: 'store-1',
      scopeLocation,
      scopeDepartment: scopeLocation ? 'PRODUCE' : null,
      status: 'SUBMITTED',
      startedBy: 'u1',
      submittedBy: 'u1',
      approvedBy: null,
      startedAt: '2027-01-01T12:00:00.000Z',
      submittedAt: '2027-01-01T15:00:00.000Z',
      approvedAt: null,
      lineCount: lines.length,
    },
    lines,
    summary: summarizeCountReview(lines),
    departmentReport: groupCountReviewByDepartment(lines),
    storeName: 'FreshLoop Market',
    countReportEmail: 'counts@store.test',
    departmentLabel: scopeLocation ? 'Produce' : 'Full store',
    submittedByName: 'Alex Manager',
    approvedByName: null,
    countDate: '2027-01-01',
  };
}

test('countReportPdfFilename is a safe ASCII slug', () => {
  assert.equal(
    countReportPdfFilename({ scopeLabel: 'Full store', isoDate: '2027-01-01' }),
    'physical-count-report-full-store-2027-01-01.pdf'
  );
  assert.equal(
    countReportPdfFilename({ scopeLabel: 'Produce', isoDate: '2027-01-01' }),
    'physical-count-report-produce-2027-01-01.pdf'
  );
});

test('builds a Letter PDF for a single-department count', async () => {
  const bytes = await buildCountReportPdf(
    reportData([line({ id: '1' }), line({ id: '2', productName: 'Pears' })], 'Retail_Floor')
  );
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString('utf8'), '%PDF-');
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount() >= 1, true);
  const page = doc.getPage(0);
  assert.equal(page.getWidth(), 612);
  assert.equal(page.getHeight(), 792);
});

test('builds a multi-department full-store PDF and paginates 60+ lines', async () => {
  const lines = Array.from({ length: 64 }, (_, index) =>
    line({
      id: `l${index}`,
      productName: `Product ${index} with a very long grocery name that should truncate`,
      departmentCode: index % 2 === 0 ? 'PRODUCE' : 'DAIRY',
      departmentName: index % 2 === 0 ? 'Produce' : 'Dairy',
      departmentSortOrder: index % 2 === 0 ? 10 : 20,
    })
  );
  const bytes = await buildCountReportPdf(reportData(lines, null));
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount() >= 2, true);
  assert.equal(doc.getPage(0).getWidth(), 612);
  assert.equal(doc.getPage(0).getHeight(), 792);
});

test('PDF line cap keeps 500 lines and reports omitted rows', () => {
  const lines = Array.from({ length: COUNT_REPORT_PDF_LINE_CAP + 12 }, (_, index) =>
    line({ id: `cap-${index}` })
  );
  const capped = capCountReportPdfLines(lines);
  assert.equal(capped.lines.length, COUNT_REPORT_PDF_LINE_CAP);
  assert.equal(capped.omitted, 12);
});

test('PDF states the line cap and uses Var units / Var $ labels', async () => {
  const lines = Array.from({ length: COUNT_REPORT_PDF_LINE_CAP + 3 }, (_, index) =>
    line({
      id: `pdf-cap-${index}`,
      productName: `Cap item ${index}`,
    })
  );
  const bytes = await buildCountReportPdf(reportData(lines, 'Retail_Floor'));
  const extracted = await extractTextFromPriceListPdf(Buffer.from(bytes));
  assert.match(extracted.text, /Var units/);
  assert.match(extracted.text, /Var \$/);
  assert.match(
    extracted.text,
    new RegExp(`Showing first ${COUNT_REPORT_PDF_LINE_CAP} of ${lines.length} lines`)
  );
  assert.doesNotMatch(extracted.text, /\bd units\b/);
});

test('assertCountReportPdfSize rejects PDFs over 3 MB with 413', () => {
  const oversized = new Uint8Array(COUNT_REPORT_PDF_MAX_BYTES + 1);
  assert.throws(
    () => assertCountReportPdfSize(oversized),
    (error: unknown) =>
      error instanceof InventoryLedgerError &&
      error.statusCode === 413 &&
      error.code === 'COUNT_REPORT_PDF_TOO_LARGE'
  );
  assert.doesNotThrow(() => assertCountReportPdfSize(new Uint8Array([0x25, 0x50, 0x44, 0x46])));
});

test('PDF generation survives Unicode item names', async () => {
  const bytes = await buildCountReportPdf(
    reportData(
      [
        line({
          id: 'u1',
          productName: 'Jalapeño — 🌶 extra naïve café',
        }),
      ],
      null
    )
  );
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString('utf8'), '%PDF-');
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
});
