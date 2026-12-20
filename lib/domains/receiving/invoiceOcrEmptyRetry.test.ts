import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  invoiceOcrStructuredGenerationExtras,
} from '@/lib/domains/ai/invoiceOcrResponseSchema';
import {
  decideEmptyReadRetry,
  INVOICE_OCR_EMPTY_RETRY_MIN_REMAINING_MS,
  invoiceOcrAttemptLogLine,
  invoiceOcrRetryGenerationExtras,
  pickBetterRead,
} from '@/lib/domains/receiving/invoiceOcrEmptyRetry';

const deadline = 50_000;

test('decideEmptyReadRetry gates empty reads on time and attempt', () => {
  assert.deepEqual(
    decideEmptyReadRetry({ parsed: {}, attempt: 1, nowMs: 10_000, deadlineAtMs: deadline }),
    { retry: true, reason: 'lines_missing' }
  );
  assert.deepEqual(
    decideEmptyReadRetry({ parsed: { lineItems: [] }, attempt: 1, nowMs: 10_000, deadlineAtMs: deadline }),
    { retry: true, reason: 'lines_missing' }
  );
  assert.deepEqual(
    decideEmptyReadRetry({
      parsed: { lineItems: [{ name: 'x' }] },
      attempt: 1,
      nowMs: 10_000,
      deadlineAtMs: deadline,
    }),
    { retry: false, reason: 'has_lines' }
  );
  assert.deepEqual(
    decideEmptyReadRetry({ parsed: null, attempt: 1, nowMs: 10_000, deadlineAtMs: deadline }),
    { retry: false, reason: 'not_an_object' }
  );
  assert.deepEqual(
    decideEmptyReadRetry({ parsed: [], attempt: 1, nowMs: 10_000, deadlineAtMs: deadline }),
    { retry: false, reason: 'not_an_object' }
  );
  assert.deepEqual(
    decideEmptyReadRetry({ parsed: {}, attempt: 2, nowMs: 10_000, deadlineAtMs: deadline }),
    { retry: false, reason: 'already_retried' }
  );
  assert.deepEqual(
    decideEmptyReadRetry({
      parsed: {},
      attempt: 1,
      nowMs: deadline - 11_999,
      deadlineAtMs: deadline,
    }),
    { retry: false, reason: 'no_time' }
  );
  assert.deepEqual(
    decideEmptyReadRetry({
      parsed: {},
      attempt: 1,
      nowMs: deadline - INVOICE_OCR_EMPTY_RETRY_MIN_REMAINING_MS,
      deadlineAtMs: deadline,
    }),
    { retry: true, reason: 'lines_missing' }
  );
});

test('pickBetterRead prefers a non-empty line list', () => {
  const empty = { lineItems: [] };
  const withLine = { lineItems: [{ name: 'A' }] };
  assert.deepEqual(pickBetterRead(empty, withLine), withLine);
  assert.deepEqual(pickBetterRead(withLine, empty), withLine);
});

test('retry generation extras use HIGH resolution and the same schema object', () => {
  assert.equal(invoiceOcrRetryGenerationExtras.mediaResolution, 'MEDIA_RESOLUTION_HIGH');
  assert.equal(invoiceOcrStructuredGenerationExtras.mediaResolution, 'MEDIA_RESOLUTION_MEDIUM');
  assert.equal(invoiceOcrRetryGenerationExtras.responseSchema, invoiceOcrStructuredGenerationExtras.responseSchema);
});

test('invoiceOcrAttemptLogLine logs counts and resolution only', () => {
  const line1 = invoiceOcrAttemptLogLine(1, { lineCount: 0, lineItemsIsArray: false, keyCount: 1 }, 'STOP');
  assert.match(line1, /attempt=1/);
  assert.match(line1, /resolution=MEDIUM/);
  assert.match(line1, /lineCount=0/);
  const line2 = invoiceOcrAttemptLogLine(2, { lineCount: 3, lineItemsIsArray: true, keyCount: 5 }, 'MAX_TOKENS');
  assert.match(line2, /resolution=HIGH/);
  assert.doesNotMatch(line1, /\$/);
});

function extractReadInvoiceModelJsonBody(source: string): string {
  const start = source.indexOf('async function readInvoiceModelJson');
  assert.notEqual(start, -1);
  const next = source.indexOf('\n/** One page of a multi-page scan', start);
  assert.notEqual(next, -1);
  return source.slice(start, next);
}

test('readInvoiceModelJson wires retry helpers and two single-model attempts', () => {
  const route = fs.readFileSync(path.join(process.cwd(), 'app/api/invoice-ocr/route.ts'), 'utf8');
  assert.match(route, /decideEmptyReadRetry/);
  assert.match(route, /pickBetterRead/);
  assert.match(route, /invoiceOcrRetryGenerationExtras/);
  assert.match(route, /INVOICE_OCR_READING_RULES/);
  assert.equal(route.includes('Ignore handwriting and signatures'), false);
  const body = extractReadInvoiceModelJsonBody(route);
  const calls = body.match(/generateContentWithFallback\(/g) ?? [];
  assert.equal(calls.length, 2);
  const maxOne = body.match(/maxModelsToTry: 1/g) ?? [];
  assert.equal(maxOne.length, 2);
  assert.equal(body.includes('maxModelsToTry: 5'), false);
});