import assert from 'node:assert/strict';
import test from 'node:test';
import { INVOICE_OCR_READING_RULES } from '@/lib/domains/ai/invoiceOcrPrompt';
import { INVOICE_OCR_RESPONSE_SCHEMA } from '@/lib/domains/ai/invoiceOcrResponseSchema';
import { invoiceOcrModelSchema } from '@/lib/domains/receiving/invoiceOcrModel';

test('invoice OCR reading rules cover handwriting and column mapping', () => {
  assert.match(INVOICE_OCR_READING_RULES, /handwritten/i);
  assert.match(INVOICE_OCR_READING_RULES, /PAID/);
  assert.match(INVOICE_OCR_READING_RULES, /signatures/i);
  assert.match(INVOICE_OCR_READING_RULES, /notes field/i);
  assert.match(INVOICE_OCR_READING_RULES, /quantity × unitCost|quantity.*unitCost/i);
  assert.equal(INVOICE_OCR_READING_RULES.includes('Ignore handwriting'), false);
  assert.equal(INVOICE_OCR_READING_RULES.includes('"terms"'), false);
  assert.equal(INVOICE_OCR_READING_RULES.includes('"ordered"'), false);
});

test('invoice OCR response schema requires lineItems and optional notes without minItems', () => {
  assert.deepEqual(INVOICE_OCR_RESPONSE_SCHEMA.required, ['lineItems']);
  assert.equal(INVOICE_OCR_RESPONSE_SCHEMA.properties.notes.type, 'STRING');
  const lineItems = INVOICE_OCR_RESPONSE_SCHEMA.properties.lineItems as Record<string, unknown>;
  assert.equal('minItems' in lineItems, false);
  const headerKeys = Object.keys(INVOICE_OCR_RESPONSE_SCHEMA.properties);
  for (const key of ['vendorName', 'invoiceNumber', 'pageNumber', 'invoiceDate', 'orderDate', 'subtotal', 'hst', 'pst', 'gst', 'lineItems']) {
    assert.ok(headerKeys.includes(key), `missing ${key}`);
  }
});

test('zod model schema accepts notes on an otherwise valid payload', () => {
  const parsed = invoiceOcrModelSchema.safeParse({
    vendorName: 'Vendor',
    invoiceNumber: '1',
    invoiceDate: '2026-01-01',
    notes: '(12 DIPS EXCHANGED)',
    lineItems: [
      {
        name: 'Dip',
        department: 'DELI_KITCHEN',
        quantity: 1,
        unit: 'cases',
        unitCost: 5,
        totalCost: 5,
      },
    ],
  });
  assert.equal(parsed.success, true);
});