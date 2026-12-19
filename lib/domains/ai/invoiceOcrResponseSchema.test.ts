import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  INVOICE_OCR_RESPONSE_SCHEMA,
  invoiceOcrStructuredGenerationExtras,
} from '@/lib/domains/ai/invoiceOcrResponseSchema';
import { invoiceOcrModelSchema } from '@/lib/domains/receiving/invoiceOcrModel';

const EXTRA_LINE_FIELDS = ['casePackSize', 'subUnit', 'caseRetailPrice', 'extractionConfidence'] as const;

test('invoice OCR response schema covers model fields and interpreted line extras', () => {
  const headerKeys = Object.keys(invoiceOcrModelSchema.shape);
  const lineKeys = Object.keys(invoiceOcrModelSchema.shape.lineItems.element.shape);
  const responseHeaderKeys = Object.keys(INVOICE_OCR_RESPONSE_SCHEMA.properties);
  const lineSchema = INVOICE_OCR_RESPONSE_SCHEMA.properties.lineItems.items as {
    properties: Record<string, unknown>;
  };
  const responseLineKeys = Object.keys(lineSchema.properties);

  for (const key of headerKeys) {
    assert.ok(responseHeaderKeys.includes(key), `missing header field ${key}`);
  }
  assert.ok(responseHeaderKeys.includes('gst'), 'gst is read from model payloads during page scan');
  for (const key of lineKeys) {
    assert.ok(responseLineKeys.includes(key), `missing line field ${key}`);
  }
  for (const key of EXTRA_LINE_FIELDS) {
    assert.ok(responseLineKeys.includes(key), `missing interpreted line field ${key}`);
  }
});

test('invoice OCR generation extras include structured output and medium media resolution', () => {
  assert.deepEqual(invoiceOcrStructuredGenerationExtras.responseSchema, INVOICE_OCR_RESPONSE_SCHEMA);
  assert.equal(invoiceOcrStructuredGenerationExtras.mediaResolution, 'MEDIA_RESOLUTION_MEDIUM');

  const route = fs.readFileSync(path.join(process.cwd(), 'app/api/invoice-ocr/route.ts'), 'utf8');
  assert.match(route, /invoiceOcrStructuredGenerationExtras/);
  assert.match(route, /temperature: 0/);
  assert.match(route, /maxOutputTokens: 16384/);
});