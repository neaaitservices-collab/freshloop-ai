import assert from 'node:assert/strict';
import test from 'node:test';
import { CATALOG_DEPARTMENTS } from '@/lib/domains/inventory/inventoryCatalog';
import {
  INVOICE_OCR_CONFIDENCE_THRESHOLD,
  combineLineConfidence,
  lineNeedsManualReview,
  normalizeExtractionConfidence,
} from '@/lib/domains/receiving/invoiceOcrConfidence';
import { interpretInvoiceOcrModel } from '@/lib/domains/receiving/invoiceOcrModel';
import {
  capSwapConfidence,
  invoiceNotesGap,
  INVOICE_OCR_SWAP_REVIEW_CONFIDENCE,
  looksLikeQtyPriceSwap,
} from '@/lib/domains/receiving/invoiceOcrReadChecks';
import { invoicePageLinesMissing, readPrintedMoneyFields } from '@/lib/domains/receiving/invoicePageScan';

const beerDepartment = CATALOG_DEPARTMENTS.find((department) => /beer/i.test(department));
assert.ok(beerDepartment);

function coldSpringsLines(quantity: number, unitCost: number) {
  const names = [
    'Biscuit Lager SKU A',
    'Biscuit Lager SKU B',
    'Biscuit Lager SKU C',
    'Biscuit Lager SKU D',
    'Biscuit Lager SKU E',
    'Biscuit Lager SKU F',
  ];
  return names.map((name) => ({
    name,
    department: beerDepartment,
    quantity,
    unit: 'cases',
    unitCost,
    totalCost: 28,
    extractionConfidence: 0.99,
  }));
}

test('Talo Crunch clean digital invoice interprets one line without swap gap', () => {
  const model = interpretInvoiceOcrModel({
    vendorName: 'Talo Crunch Inc.',
    invoiceNumber: '10136',
    invoiceDate: '2026-12-01',
    subtotal: 78,
    hst: 10.14,
    lineItems: [
      {
        name: 'Tortallo Chips Sea Salt 12 pack',
        department: 'GROCERY',
        quantity: 1,
        unit: 'cases',
        unitCost: 78,
        totalCost: 78,
      },
    ],
  });
  assert.equal(model.lineItems.length, 1);
  assert.equal(model.lineItems[0]?.lineTotalMismatch, false);
  assert.equal(model.subtotalGap, null);
  assert.equal(model.gaps.some((gap) => /swapped/i.test(gap)), false);
  assert.equal(readPrintedMoneyFields({ hst: 10.14 }).hst, 10.14);
});

test('Cold Springs correct column read has six beer lines without swap gaps', () => {
  const payload = {
    vendorName: 'Cold Springs Brewery',
    invoiceNumber: 'IN00152',
    invoiceDate: '2026-12-01',
    subtotal: 168,
    gst: 21.84,
    lineItems: coldSpringsLines(8, 3.5),
  };
  const model = interpretInvoiceOcrModel(payload);
  assert.equal(model.lineItems.length, 6);
  assert.equal(model.subtotalGap, null);
  assert.equal(model.gaps.some((gap) => /swapped/i.test(gap)), false);
  assert.equal(model.lineItems.every((line) => line.lineTotalMismatch === false), true);
});

test('Cold Springs swapped qty and price is held for manual review', () => {
  const model = interpretInvoiceOcrModel({
    vendorName: 'Cold Springs Brewery',
    invoiceNumber: 'IN00152',
    invoiceDate: '2026-12-01',
    subtotal: 168,
    gst: 21.84,
    lineItems: coldSpringsLines(3.5, 8),
  });
  for (const line of model.lineItems) {
    assert.match(line.gaps.join(' '), /may be swapped/);
    assert.equal(line.lineTotalMismatch, false);
    const confidence = normalizeExtractionConfidence(line.extractionConfidence, 'photo');
    assert.equal(lineNeedsManualReview(confidence), true);
  }
});

test("Mel's handwritten dips capture notes gap and two stock lines", () => {
  const model = interpretInvoiceOcrModel({
    vendorName: "Mel's HomeMade Dips",
    invoiceNumber: '091986',
    invoiceDate: '2026-12-01',
    subtotal: 66,
    notes: '(12 DIPS EXCHANGED)',
    lineItems: [
      {
        name: 'GARLIC DILL DIPS',
        department: 'DELI_KITCHEN',
        quantity: 6,
        unit: 'cases',
        unitCost: 5.5,
        totalCost: 33,
      },
      {
        name: 'JALAPENO CHEDDAR',
        department: 'DELI_KITCHEN',
        quantity: 6,
        unit: 'cases',
        unitCost: 5.5,
        totalCost: 33,
      },
    ],
  });
  assert.equal(model.lineItems.length, 2);
  assert.equal(model.subtotalGap, null);
  assert.equal(model.gaps.some((gap) => /12 DIPS EXCHANGED/.test(gap) && /not applied to stock/.test(gap)), true);
});

test('Paid cash in notes is informational only', () => {
  const model = interpretInvoiceOcrModel({
    vendorName: 'Vendor',
    invoiceNumber: '1',
    invoiceDate: '2026-12-01',
    notes: 'Paid cash',
    lineItems: [
      {
        name: 'Item',
        department: 'GROCERY',
        quantity: 1,
        unit: 'cases',
        unitCost: 5,
        totalCost: 5,
      },
    ],
  });
  assert.equal(model.lineItems.length, 1);
  assert.match(model.gaps.join(' '), /not applied to stock/);
});

test('looksLikeQtyPriceSwap unit tests', () => {
  assert.equal(looksLikeQtyPriceSwap({ quantity: 3.5, unitCost: 8, unit: '' }), true);
  assert.equal(looksLikeQtyPriceSwap({ quantity: 8, unitCost: 3.5, unit: '' }), false);
  assert.equal(looksLikeQtyPriceSwap({ quantity: 3.5, unitCost: 8, unit: 'lbs' }), false);
  assert.equal(looksLikeQtyPriceSwap({ quantity: 0.5, unitCost: 8, unit: '' }), false);
  assert.equal(looksLikeQtyPriceSwap({ quantity: 3.333, unitCost: 8, unit: '' }), false);
  assert.equal(looksLikeQtyPriceSwap({ quantity: 3.5, unitCost: 8.5, unit: '' }), false);
  assert.equal(looksLikeQtyPriceSwap({ quantity: 3.5, unitCost: 8, unit: 'kg' }), false);
});

test('capSwapConfidence and invoiceNotesGap', () => {
  assert.equal(capSwapConfidence(0.99), 0.84);
  assert.equal(capSwapConfidence(0.5), 0.5);
  assert.equal(capSwapConfidence(95), 0.84);
  assert.equal(capSwapConfidence('x'), 0.84);
  assert.equal(invoiceNotesGap(''), null);
  assert.equal(invoiceNotesGap('   '), null);
  const long = 'x'.repeat(300);
  const gap = invoiceNotesGap(long);
  assert.ok(gap);
  const inner = gap.match(/"([^"]*)"/)?.[1] ?? '';
  assert.equal(inner.length, 160);
  assert.equal(inner, 'x'.repeat(160));
  const control = invoiceNotesGap('a\u0007b\tc');
  assert.match(control ?? '', /"a b c"/);
});

test('swap review confidence sits below manual review threshold', () => {
  assert.equal(lineNeedsManualReview(INVOICE_OCR_SWAP_REVIEW_CONFIDENCE), true);
  assert.ok(INVOICE_OCR_SWAP_REVIEW_CONFIDENCE < INVOICE_OCR_CONFIDENCE_THRESHOLD);
});

/** Mirrors `evaluateCostGuardrailSync` confidence rules after the qty/price swap fix. */
function guardrailReviewForLinkMatch(
  line: { qtyPriceSwap?: boolean; extractionConfidence: unknown; quantityUnreadable: boolean },
  linkMatch: boolean
): { lineConfidence: number; needsManualReview: boolean } {
  const extractionConfidence = normalizeExtractionConfidence(line.extractionConfidence, 'photo');
  const matchConfidence = linkMatch ? 1 : null;
  const lineConfidence = line.qtyPriceSwap
    ? Math.min(extractionConfidence, INVOICE_OCR_SWAP_REVIEW_CONFIDENCE)
    : linkMatch
      ? 1
      : combineLineConfidence(extractionConfidence, matchConfidence);
  const needsManualReview =
    line.qtyPriceSwap === true ||
    lineNeedsManualReview(lineConfidence) ||
    line.quantityUnreadable === true;
  return { lineConfidence, needsManualReview };
}

test('swapped line matched by supplier code stays below review threshold', () => {
  const model = interpretInvoiceOcrModel({
    vendorName: 'Cold Springs Brewery',
    invoiceNumber: 'IN00152',
    invoiceDate: '2026-12-01',
    lineItems: [
      {
        name: 'Biscuit Lager SKU A',
        code: 'CS-LAGER-01',
        department: beerDepartment,
        quantity: 3.5,
        unit: 'cases',
        unitCost: 8,
        totalCost: 28,
        extractionConfidence: 0.99,
      },
    ],
  });
  const line = model.lineItems[0];
  assert.ok(line);
  assert.equal(line.qtyPriceSwap, true);
  const review = guardrailReviewForLinkMatch(line, true);
  assert.ok(review.lineConfidence < INVOICE_OCR_CONFIDENCE_THRESHOLD);
  assert.equal(review.needsManualReview, true);
  assert.equal(review.lineConfidence, INVOICE_OCR_SWAP_REVIEW_CONFIDENCE);
});

test('invoicePageLinesMissing detects production zero-line reads', () => {
  assert.equal(invoicePageLinesMissing({}), true);
  assert.equal(invoicePageLinesMissing({ lineItems: [] }), true);
  assert.equal(
    invoicePageLinesMissing({
      lineItems: [
        { name: 'GARLIC DILL DIPS' },
        { name: 'JALAPENO CHEDDAR' },
      ],
    }),
    false
  );
});