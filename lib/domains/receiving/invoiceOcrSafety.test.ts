import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  INVOICE_OCR_CONFIDENCE_THRESHOLD,
  lineNeedsManualReview,
} from '@/lib/domains/receiving/invoiceOcrConfidence';
import {
  interpretInvoiceOcrModel,
  invoiceOcrLineTotalSchema,
  invoiceOcrModelSchema,
  invoiceOcrMoneySchema,
  invoiceOcrQuantitySchema,
  invoiceOcrUnitCostSchema,
} from '@/lib/domains/receiving/invoiceOcrModel';
import {
  assessInvoiceLineSafety,
  gateLineWithSafety,
  INVOICE_OCR_BOUNDS,
  INVOICE_OCR_SAFETY_REVIEW_CONFIDENCE,
  sumInvoiceExtendedTotal,
} from '@/lib/domains/receiving/invoiceOcrSafety';

test('bounds and safety ceiling', () => {
  assert.equal(INVOICE_OCR_BOUNDS.maxQuantity, 10_000);
  assert.equal(INVOICE_OCR_BOUNDS.maxCasePackSize, 5_000);
  assert.equal(INVOICE_OCR_BOUNDS.maxUnitCost, 10_000);
  assert.equal(INVOICE_OCR_BOUNDS.maxLineTotal, 50_000);
  assert.equal(INVOICE_OCR_BOUNDS.maxInvoiceTotal, 250_000);
  assert.equal(INVOICE_OCR_BOUNDS.maxMoney, 250_000);
  assert.ok(INVOICE_OCR_SAFETY_REVIEW_CONFIDENCE < INVOICE_OCR_CONFIDENCE_THRESHOLD);
  assert.equal(lineNeedsManualReview(0.84), true);
});

test('schemas enforce ceilings', () => {
  assert.equal(invoiceOcrQuantitySchema.safeParse(10_000).success, true);
  assert.equal(invoiceOcrQuantitySchema.safeParse(10_001).success, false);
  assert.equal(invoiceOcrMoneySchema.safeParse(250_000).success, true);
  assert.equal(invoiceOcrMoneySchema.safeParse(250_001).success, false);
  assert.equal(invoiceOcrUnitCostSchema.safeParse(10_000).success, true);
  assert.equal(invoiceOcrUnitCostSchema.safeParse(10_001).success, false);
  assert.equal(invoiceOcrLineTotalSchema.safeParse(50_000).success, true);
  assert.equal(invoiceOcrLineTotalSchema.safeParse(50_001).success, false);
  assert.equal(invoiceOcrMoneySchema.safeParse('  $1,250.50 ').data, 1250.5);
  assert.equal(
    invoiceOcrModelSchema.safeParse({
      vendorName: 'V',
      invoiceNumber: '1',
      invoiceDate: '2026-01-01',
      lineItems: [
        {
          name: 'Item',
          department: 'PRODUCE',
          quantity: 1,
          unit: 'cases',
          unitCost: 10_001,
          totalCost: 10_001,
        },
      ],
    }).success,
    false
  );
});

function oneLine(overrides: Record<string, unknown>) {
  return interpretInvoiceOcrModel({
    vendorName: 'Vendor',
    invoiceNumber: 'INV-1',
    invoiceDate: '2026-06-01',
    lineItems: [
      {
        name: 'Line',
        department: 'PRODUCE',
        quantity: 3,
        unit: 'cases',
        casePackSize: 12,
        unitCost: 17.8,
        totalCost: 53.4,
        ...overrides,
      },
    ],
  });
}

test('interpretInvoiceOcrModel quantity over limit', () => {
  const model = oneLine({ quantity: 10_001 });
  const line = model.lineItems[0];
  assert.equal(line?.quantityUnreadable, true);
  assert.equal(line?.quantity, 0);
});

test('interpretInvoiceOcrModel unit cost over limit', () => {
  const model = oneLine({ unitCost: 10_001, totalCost: 10_001 });
  const line = model.lineItems[0];
  assert.equal(line?.costUnreadable, true);
  assert.equal(line?.unitCost, 0);
});

test('interpretInvoiceOcrModel pack over limit', () => {
  const model = oneLine({ casePackSize: 5_001 });
  const line = model.lineItems[0];
  assert.equal(line?.unitInvalid, true);
  assert.equal(line?.casePackSize, 1);
  assert.ok(line?.gaps.some((g) => g.includes('5000 limit')));
  const ok = oneLine({ casePackSize: 5_000 });
  assert.equal(ok.lineItems[0]?.unitInvalid, false);
});

test('interpretInvoiceOcrModel printed line total over limit', () => {
  const model = oneLine({ quantity: 1, unitCost: 5, totalCost: 50_001 });
  const line = model.lineItems[0];
  assert.equal(line?.lineTotalMismatch, true);
  assert.equal(line?.unitCost, 5);
});

test('normal invoice line unchanged', () => {
  const line = oneLine({}).lineItems[0];
  assert.equal(line?.unitInvalid, false);
  assert.equal(line?.quantityUnreadable, false);
});

test('safety assess with cost history', () => {
  const assessment = assessInvoiceLineSafety({
    quantity: 4,
    unitCost: 800,
    totalCost: 3200,
    casePackSize: 1,
    hasCostHistory: true,
    invoiceExtendedTotal: 3200,
  });
  assert.deepEqual(assessment.flags, []);
});

test('tier-1 high value no history', () => {
  const a = assessInvoiceLineSafety({
    quantity: 2,
    unitCost: 800,
    totalCost: 1600,
    casePackSize: 1,
    hasCostHistory: false,
    invoiceExtendedTotal: 1600,
  });
  assert.ok(a.flags.includes('high_value_no_cost_history'));
  assert.equal(a.requiresApproval, true);
  assert.equal(a.confidenceCeiling, null);

  const b = assessInvoiceLineSafety({
    quantity: 1,
    unitCost: 750,
    totalCost: 750,
    casePackSize: 1,
    hasCostHistory: false,
    invoiceExtendedTotal: 750,
  });
  assert.ok(b.flags.includes('high_value_no_cost_history'));

  const c = assessInvoiceLineSafety({
    quantity: 1,
    unitCost: 749.99,
    totalCost: 749.99,
    casePackSize: 1,
    hasCostHistory: false,
    invoiceExtendedTotal: 749.99,
  });
  assert.equal(c.flags.length, 0);
});

test('tier-2 line total caps confidence', () => {
  const assessment = assessInvoiceLineSafety({
    quantity: 1,
    unitCost: 60_000,
    totalCost: 60_000,
    casePackSize: 1,
    hasCostHistory: true,
    invoiceExtendedTotal: 60_000,
  });
  assert.equal(assessment.confidenceCeiling, INVOICE_OCR_SAFETY_REVIEW_CONFIDENCE);
  assert.ok(assessment.flags.includes('line_total_over_limit'));
});

test('invoice total over limit flags lines', () => {
  const total = sumInvoiceExtendedTotal([
    { quantity: 100, unitCost: 3000 },
    { quantity: 1, unitCost: 1 },
  ]);
  assert.ok(total > INVOICE_OCR_BOUNDS.maxInvoiceTotal);
  const assessment = assessInvoiceLineSafety({
    quantity: 1,
    unitCost: 1,
    totalCost: 1,
    casePackSize: 1,
    hasCostHistory: true,
    invoiceExtendedTotal: total,
  });
  assert.ok(assessment.flags.includes('invoice_total_over_limit'));
});

test('gateLineWithSafety cannot clear flags with confidence 1', () => {
  const tier2 = assessInvoiceLineSafety({
    quantity: 1,
    unitCost: 60_000,
    totalCost: 60_000,
    casePackSize: 1,
    hasCostHistory: true,
    invoiceExtendedTotal: 60_000,
  });
  const g2 = gateLineWithSafety({
    lineConfidence: 1,
    requiresApproval: false,
    guardrailReason: null,
    assessment: tier2,
  });
  assert.equal(g2.lineConfidence, INVOICE_OCR_SAFETY_REVIEW_CONFIDENCE);

  const tier1 = assessInvoiceLineSafety({
    quantity: 2,
    unitCost: 800,
    totalCost: 1600,
    casePackSize: 1,
    hasCostHistory: false,
    invoiceExtendedTotal: 1600,
  });
  const g1 = gateLineWithSafety({
    lineConfidence: 1,
    requiresApproval: false,
    guardrailReason: null,
    assessment: tier1,
  });
  assert.equal(g1.requiresApproval, true);
  assert.ok(g1.guardrailReason?.includes('Safety check:'));
});

test('gateLineWithSafety never raises confidence or clears approval', () => {
  const empty = assessInvoiceLineSafety({
    quantity: 1,
    unitCost: 1,
    totalCost: 1,
    casePackSize: 1,
    hasCostHistory: true,
    invoiceExtendedTotal: 1,
  });
  const low = gateLineWithSafety({
    lineConfidence: 0.5,
    requiresApproval: true,
    guardrailReason: null,
    assessment: empty,
  });
  assert.equal(low.lineConfidence, 0.5);
  assert.equal(low.requiresApproval, true);
  assert.equal(low.guardrailReason, null);
});

test('non-finite inputs never throw', () => {
  const assessment = assessInvoiceLineSafety({
    quantity: Number.NaN,
    unitCost: Number.POSITIVE_INFINITY,
    totalCost: -5,
    casePackSize: Number.NaN,
    hasCostHistory: false,
    invoiceExtendedTotal: Number.NaN,
  });
  assert.equal(assessment.flags.length, 0);
});

test('sumInvoiceExtendedTotal ignores non-finite lines', () => {
  assert.equal(sumInvoiceExtendedTotal([{ quantity: Number.NaN, unitCost: 10 }]), 0);
  assert.equal(sumInvoiceExtendedTotal([{ quantity: 2, unitCost: 5 }]), 10);
});

test('route wires the safety gate', () => {
  const route = fs.readFileSync(path.join(process.cwd(), 'app/api/invoice-ocr/route.ts'), 'utf8');
  assert.match(route, /assessInvoiceLineSafety\(/);
  assert.match(route, /gateLineWithSafety\(/);
  assert.match(route, /sumInvoiceExtendedTotal\(/);
  assert.match(route, /requires_approval: gated\.requiresApproval/);
  const gateIdx = route.indexOf('gateLineWithSafety(');
  const baseIdx = route.indexOf('const baseLineConfidence');
  const reviewIdx = route.indexOf('const needsManualReview', baseIdx);
  assert.ok(baseIdx > 0 && gateIdx > baseIdx && reviewIdx > gateIdx);
});