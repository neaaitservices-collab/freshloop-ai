import assert from 'node:assert/strict';
import test from 'node:test';
import type { InvoiceOcrResult } from '@/lib/types';
import {
  PRICE_LIST_NEEDS_REVIEW_UNIT,
  PRICE_LIST_PDF_MAX_BYTES,
  PRICE_LIST_PDF_MAX_PAGES,
  PriceListOcrTimeoutError,
  assertPriceListPdfBuffer,
  extractTextFromPriceListPdf,
  joinPdfTextItemsIntoPageText,
  parsePriceListFromExtractedText,
  parsePriceListPdfBuffer,
  priceListPdfDigitalExtractionInsufficient,
  priceListPdfLooksScanned,
  priceListSourceUsesReviewFlow,
  runPriceListOcrWithTimeout,
  validatePriceListLineEdit,
} from '@/lib/domains/suppliers/priceListPdf';

/** Minimal PDF with selectable Helvetica text (digital, not scanned). */
function buildPdfWithText(label: string): Buffer {
  const content = `BT /F1 12 Tf 72 720 Td (${label}) Tj ET`;
  const stream = `5 0 obj << /Length ${Buffer.byteLength(content)} >> stream\n${content}\nendstream\n`;
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  const add = (body: string) => {
    offsets.push(Buffer.byteLength(chunks.join('')));
    chunks.push(body);
  };
  add('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
  add('2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj\n');
  add(
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n'
  );
  add('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n');
  add(stream);
  const xrefStart = Buffer.byteLength(chunks.join(''));
  const size = 6;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let index = 1; index < size; index += 1) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer << /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(xref);
  return Buffer.from(chunks.join(''));
}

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

test('extractTextFromPriceListPdf reads text from a minimal digital PDF without worker errors', async () => {
  const buffer = buildPdfWithText('FreshLoop');
  const extracted = await extractTextFromPriceListPdf(buffer);
  assert.equal(extracted.pageCount, 1);
  assert.match(extracted.text, /FreshLoop/);
});

test('joinPdfTextItemsIntoPageText groups items by Y into separate table rows', () => {
  const text = joinPdfTextItemsIntoPageText([
    { str: 'Apples', transform: [1, 0, 0, 1, 72, 700] },
    { str: '2.50', transform: [1, 0, 0, 1, 300, 700] },
    { str: 'Bananas', transform: [1, 0, 0, 1, 72, 680] },
    { str: '1.80', transform: [1, 0, 0, 1, 300, 682] },
  ]);
  const lines = text.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? '', /Apples/);
  assert.match(lines[0] ?? '', /2\.50/);
  assert.match(lines[1] ?? '', /Bananas/);
  const rows = parsePriceListFromExtractedText(text);
  assert.equal(rows.length, 2);
});

test('priceListPdfDigitalExtractionInsufficient detects sparse parsing on dense price text', () => {
  const dense = Array.from({ length: 8 }, (_, index) => `SKU-${index}  Product ${index}  ${index + 1}.25`).join(
    '\n'
  );
  assert.equal(priceListPdfDigitalExtractionInsufficient(dense, 1, 1), true);
  assert.equal(priceListPdfDigitalExtractionInsufficient(dense, 1, 8), false);
});

test('priceListSourceUsesReviewFlow covers pdf image and flagged lines', () => {
  assert.equal(priceListSourceUsesReviewFlow('list.pdf', [{ unit: 'units' }]), true);
  assert.equal(priceListSourceUsesReviewFlow('page.jpg', [{ unit: 'units' }]), true);
  assert.equal(
    priceListSourceUsesReviewFlow('list.csv', [{ unit: PRICE_LIST_NEEDS_REVIEW_UNIT }]),
    true
  );
  assert.equal(priceListSourceUsesReviewFlow('list.csv', [{ unit: 'units' }]), false);
});

test('parsePriceListFromExtractedText reads CSV embedded in PDF text', () => {
  const text = `Supplier SKU,Product name,Pack,Unit cost,Unit
SKU-9,Local apples,12ct,18.50,units`;
  const rows = parsePriceListFromExtractedText(text);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.rawName, 'Local apples');
  assert.equal(rows[0]?.unitCost, 18.5);
  assert.equal(rows[0]?.needsReview, false);
});

test('parsePriceListFromExtractedText keeps a printed units value', () => {
  const rows = parsePriceListFromExtractedText('Local apples  18.50  units');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.rawName, 'Local apples');
  assert.equal(rows[0]?.unitCost, 18.5);
  assert.equal(rows[0]?.unit, 'units');
});

test('parsePriceListFromExtractedText falls back to case only when no unit is printed', () => {
  const rows = parsePriceListFromExtractedText('Local apples  18.50');
  assert.equal(rows[0]?.unit, 'case');
});

test('parsePriceListFromExtractedText keeps unknown trailing units dozen and pint', () => {
  const dozen = parsePriceListFromExtractedText('Sweet corn  12.00  dozen');
  const pint = parsePriceListFromExtractedText('Cherry tomatoes  4.50  pint');
  assert.equal(dozen[0]?.unit, 'dozen');
  assert.equal(pint[0]?.unit, 'pint');
  assert.notEqual(dozen[0]?.unit, 'case');
  assert.notEqual(pint[0]?.unit, 'case');
});

test('parsePriceListFromExtractedText keeps the unit price when an extended price follows', () => {
  const rows = parsePriceListFromExtractedText('Roma tomatoes  4.50  54.00');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.rawName, 'Roma tomatoes');
  assert.equal(rows[0]?.unitCost, 4.5);
  assert.equal(rows[0]?.packDescription, '54.00');
});

test('parsePriceListFromExtractedText prefers a later decimal only after a size token', () => {
  const rows = parsePriceListFromExtractedText('Honeycrisp apples  140  34.00  68.00');
  assert.match(rows[0]?.rawName ?? '', /Honeycrisp apples/);
  assert.equal(rows[0]?.unitCost, 34);
  assert.equal(rows[0]?.packDescription, '68.00');
});

test('parsePriceListFromExtractedText locates duplicate price values by position', () => {
  const rows = parsePriceListFromExtractedText('Gala apples  2.50  2.50  case');
  assert.equal(rows[0]?.rawName, 'Gala apples');
  assert.equal(rows[0]?.unitCost, 2.5);
  assert.equal(rows[0]?.packDescription, '2.50');
  assert.equal(rows[0]?.unit, 'case');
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