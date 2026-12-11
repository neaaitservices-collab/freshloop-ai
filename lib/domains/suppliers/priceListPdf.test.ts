import assert from 'node:assert/strict';
import test from 'node:test';
import type { InvoiceOcrResult } from '@/lib/types';
import {
  PRICE_LIST_NEEDS_REVIEW_UNIT,
  PRICE_LIST_PDF_MAX_BYTES,
  PRICE_LIST_PDF_MAX_PAGES,
  PriceListOcrTimeoutError,
  assertPriceListPdfBuffer,
  parsePriceListFromExtractedText,
  parsePriceListPdfBuffer,
  priceListPdfLooksScanned,
  runPriceListOcrWithTimeout,
  validatePriceListLineEdit,
} from '@/lib/domains/suppliers/priceListPdf';

function buildPdf(pageCount: number): Buffer {
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  const add = (body: string) => {
    offsets.push(Buffer.byteLength(chunks.join('')));
    chunks.push(body);
  };
  add('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
  const kids = Array.from({ length: pageCount }, (_, index) => `${index + 3} 0 R`).join(' ');
  add(`2 0 obj << /Type /Pages /Count ${pageCount} /Kids [${kids}] >> endobj\n`);
  for (let index = 0; index < pageCount; index += 1) {
    add(`${index + 3} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n`);
  }
  const xrefStart = Buffer.byteLength(chunks.join(''));
  const size = pageCount + 3;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let index = 1; index < size; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer << /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(xref);
  return Buffer.from(chunks.join(''));
}

test('parsePriceListFromExtractedText reads CSV embedded in PDF text', () => {
  const text = `Supplier SKU,Product name,Pack,Unit cost,Unit
SKU-9,Local apples,12ct,18.50,units`;
  const rows = parsePriceListFromExtractedText(text);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.rawName, 'Local apples');
  assert.equal(rows[0]?.unitCost, 18.5);
  assert.equal(rows[0]?.needsReview, false);
});

test('priceListPdfLooksScanned treats sparse text as scanned', () => {
  assert.equal(priceListPdfLooksScanned('   \n  ', 2), true);
  assert.equal(
    priceListPdfLooksScanned(
      'Supplier SKU,Product name,Pack,Unit cost,Unit\nA,Apples,1,2.00,units',
      1
    ),
    false
  );
});

test('assertPriceListPdfBuffer rejects oversize and too many pages', () => {
  const big = Buffer.alloc(PRICE_LIST_PDF_MAX_BYTES + 1, 0);
  big.write('%PDF-1.4\n%%EOF');
  assert.throws(() => assertPriceListPdfBuffer(big), /10 MB/);
  const manyPages = buildPdf(PRICE_LIST_PDF_MAX_PAGES + 1);
  assert.throws(() => assertPriceListPdfBuffer(manyPages), /too many pages/);
});

test('parsePriceListPdfBuffer falls back to invoice OCR for scanned PDFs', async () => {
  const scannedPdf = buildPdf(1);
  const mockOcr = async (): Promise<InvoiceOcrResult> => ({
    vendorName: 'Vendor',
    invoiceNumber: 'PL-1',
    invoiceDate: '2026-01-01',
    totalAmount: 10,
    departmentBreakdown: {
      PRODUCE: 10,
      DAIRY: 0,
      BAKERY: 0,
      PANTRY: 0,
      DELI_KITCHEN: 0,
      GROCERY: 0,
    },
    lineItems: [
      {
        name: 'OCR tomatoes',
        department: 'PRODUCE',
        quantity: 1,
        unit: 'cases',
        casePackSize: 12,
        subUnit: 'units',
        unitCost: 22,
        totalCost: 22,
        needsManualReview: true,
      },
    ],
  });
  const parsed = await parsePriceListPdfBuffer(scannedPdf, { ocr: mockOcr });
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0]?.rawName, 'OCR tomatoes');
  assert.equal(parsed.rows[0]?.needsReview, true);
  assert.equal(parsed.rows[0]?.unit, PRICE_LIST_NEEDS_REVIEW_UNIT);
  assert.equal(PRICE_LIST_PDF_MAX_PAGES, 20);
});

test('OCR lines with missing fields are flagged needs_review and retained', async () => {
  const scannedPdf = buildPdf(1);
  const mockOcr = async (): Promise<InvoiceOcrResult> => ({
    vendorName: 'Vendor',
    invoiceNumber: 'PL-2',
    invoiceDate: '2026-01-01',
    totalAmount: 0,
    departmentBreakdown: {
      PRODUCE: 0,
      DAIRY: 0,
      BAKERY: 0,
      PANTRY: 0,
      DELI_KITCHEN: 0,
      GROCERY: 0,
    },
    lineItems: [
      {
        name: '',
        department: 'PRODUCE',
        quantity: 1,
        unit: 'cases',
        casePackSize: 1,
        subUnit: 'units',
        unitCost: Number.NaN,
        totalCost: 0,
        lineConfidence: 0.2,
      },
    ],
  });
  const parsed = await parsePriceListPdfBuffer(scannedPdf, { ocr: mockOcr });
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0]?.needsReview, true);
  assert.equal(parsed.rows[0]?.unit, PRICE_LIST_NEEDS_REVIEW_UNIT);
  assert.match(parsed.rows[0]?.rawName ?? '', /Unread line/);
});

test('runPriceListOcrWithTimeout rejects slow OCR', async () => {
  const slow = () =>
    new Promise<InvoiceOcrResult>((resolve) => {
      setTimeout(
        () =>
          resolve({
            vendorName: 'Late',
            invoiceNumber: '1',
            invoiceDate: '2026-01-01',
            totalAmount: 0,
            departmentBreakdown: {
              PRODUCE: 0,
              DAIRY: 0,
              BAKERY: 0,
              PANTRY: 0,
              DELI_KITCHEN: 0,
              GROCERY: 0,
            },
            lineItems: [],
          }),
        80
      );
    });
  await assert.rejects(
    () => runPriceListOcrWithTimeout('abc', 'application/pdf', { ocr: slow, timeoutMs: 20 }),
    PriceListOcrTimeoutError
  );
});

test('validatePriceListLineEdit rejects unresolved review placeholder unit', () => {
  const ok = validatePriceListLineEdit({
    rawName: 'Apples',
    unitCost: 2,
    unit: 'units',
  });
  assert.equal(ok.ok, true);
  const bad = validatePriceListLineEdit({
    rawName: 'Apples',
    unitCost: 2,
    unit: 'needs_review',
  });
  assert.equal(bad.ok, false);
});