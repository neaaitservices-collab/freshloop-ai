import assert from 'node:assert/strict';
import test from 'node:test';
import { INVOICE_PHOTO_MAX_BYTES } from '@/lib/domains/ai/invoiceScan';
import {
  consumeInvoiceOcrPages,
  invoiceOcrBudgetLimits,
  invoiceOcrBudgetResponse,
  invoiceOcrScanPagesToCharge,
  INVOICE_OCR_MAX_BASE64_CHARS_PER_PAGE,
  INVOICE_OCR_MAX_REQUEST_BYTES,
  InvoiceOcrBodyTooLargeError,
  readBoundedJsonBody,
  resetInvoiceOcrBudget,
} from '@/lib/security/invoiceOcrBudget';
import {
  invoicePageRetryBodySchema,
  invoicePageScanBodySchema,
} from '@/lib/security/schemas/invoiceOcr';

test('invoiceOcrBudgetLimits defaults', () => {
  const limits = invoiceOcrBudgetLimits({});
  assert.equal(limits.userPerMinute, 40);
  assert.equal(limits.userPerDay, 400);
  assert.equal(limits.storePerDay, 1500);
});

test('invoiceOcrBudgetLimits env overrides', () => {
  assert.equal(invoiceOcrBudgetLimits({ INVOICE_OCR_MAX_PAGES_PER_USER_MIN: '12' }).userPerMinute, 12);
  for (const bad of ['abc', '0', '-5', '1.5', '']) {
    assert.equal(
      invoiceOcrBudgetLimits({ INVOICE_OCR_MAX_PAGES_PER_USER_MIN: bad }).userPerMinute,
      40
    );
  }
});

test('pages charged not requests', () => {
  resetInvoiceOcrBudget();
  const limits = { userPerMinute: 10, userPerDay: 400, storePerDay: 1500 };
  assert.equal(consumeInvoiceOcrPages({ actorId: 'u1', pages: 8, limits }).ok, true);
  const fail = consumeInvoiceOcrPages({ actorId: 'u1', pages: 3, limits });
  assert.equal(fail.ok, false);
  if (!fail.ok) assert.equal(fail.scope, 'user_minute');
});

test('rejected call charges nothing', () => {
  resetInvoiceOcrBudget();
  const limits = { userPerMinute: 10, userPerDay: 400, storePerDay: 1500 };
  consumeInvoiceOcrPages({ actorId: 'u2', pages: 8, limits });
  consumeInvoiceOcrPages({ actorId: 'u2', pages: 8, limits });
  assert.equal(consumeInvoiceOcrPages({ actorId: 'u2', pages: 2, limits }).ok, true);
});

test('minute window slides', () => {
  resetInvoiceOcrBudget();
  const limits = { userPerMinute: 5, userPerDay: 400, storePerDay: 1500 };
  const t0 = 1_700_000_000_000;
  assert.equal(consumeInvoiceOcrPages({ actorId: 'u3', pages: 5, nowMs: t0, limits }).ok, true);
  const blocked = consumeInvoiceOcrPages({ actorId: 'u3', pages: 1, nowMs: t0 + 1000, limits });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.ok(blocked.retryAfterSec >= 1 && blocked.retryAfterSec <= 60);
  }
  assert.equal(
    consumeInvoiceOcrPages({ actorId: 'u3', pages: 1, nowMs: t0 + 60_001, limits }).ok,
    true
  );
});

test('per-user day cap', () => {
  resetInvoiceOcrBudget();
  const limits = { userPerMinute: 10_000, userPerDay: 5, storePerDay: 10_000 };
  assert.equal(consumeInvoiceOcrPages({ actorId: 'day-user', pages: 5, limits }).ok, true);
  const fail = consumeInvoiceOcrPages({ actorId: 'day-user', pages: 1, limits });
  assert.equal(fail.ok, false);
  if (!fail.ok) assert.equal(fail.scope, 'user_day');
  assert.equal(consumeInvoiceOcrPages({ actorId: 'other-user', pages: 1, limits }).ok, true);
});

test('store day cap shared', () => {
  resetInvoiceOcrBudget();
  const limits = { userPerMinute: 10_000, userPerDay: 10_000, storePerDay: 3 };
  assert.equal(consumeInvoiceOcrPages({ actorId: 'a', pages: 2, limits }).ok, true);
  assert.equal(consumeInvoiceOcrPages({ actorId: 'b', pages: 1, limits }).ok, true);
  const fail = consumeInvoiceOcrPages({ actorId: 'c', pages: 1, limits });
  assert.equal(fail.ok, false);
  if (!fail.ok) assert.equal(fail.scope, 'store_day');
  resetInvoiceOcrBudget();
  assert.equal(consumeInvoiceOcrPages({ actorId: 'a', pages: 1, limits }).ok, true);
});

test('invalid pages ignored', () => {
  resetInvoiceOcrBudget();
  const limits = { userPerMinute: 5, userPerDay: 400, storePerDay: 1500 };
  assert.equal(consumeInvoiceOcrPages({ actorId: 'z', pages: 0, limits }).ok, true);
  assert.equal(consumeInvoiceOcrPages({ actorId: 'z', pages: -1, limits }).ok, true);
  assert.equal(consumeInvoiceOcrPages({ actorId: 'z', pages: 1.5, limits }).ok, true);
  assert.equal(consumeInvoiceOcrPages({ actorId: 'z', pages: 5, limits }).ok, true);
});

test('invoiceOcrScanPagesToCharge', () => {
  assert.equal(
    invoiceOcrScanPagesToCharge({
      clientScanId: '00000000-0000-4000-8000-000000000001',
      pageCount: 3,
      pages: [
        { index: 1, imageBase64: 'a' },
        { index: 2, imageBase64: 'b' },
        { index: 3, imageBase64: 'c' },
      ],
    }),
    3
  );
  const many = Array.from({ length: 12 }, (_, i) => ({ index: i + 1, imageBase64: 'x' }));
  assert.equal(
    invoiceOcrScanPagesToCharge({
      clientScanId: '00000000-0000-4000-8000-000000000002',
      pageCount: 12,
      pages: many,
    }),
    8
  );
  assert.equal(
    invoiceOcrScanPagesToCharge({
      clientScanId: '00000000-0000-4000-8000-000000000003',
      pageCount: 2,
      pages: [{ index: 1, imageBase64: 'a' }, { index: 2, imageBase64: '' }],
    }),
    1
  );
  assert.equal(invoiceOcrScanPagesToCharge({ retryPage: true }), 1);
  assert.equal(invoiceOcrScanPagesToCharge({ undoDedupe: true }), 0);
  assert.equal(invoiceOcrScanPagesToCharge({ resolveDraft: true }), 0);
  assert.equal(invoiceOcrScanPagesToCharge({ confirmCommit: true }), 0);
  assert.equal(invoiceOcrScanPagesToCharge(null), 0);
  assert.equal(invoiceOcrScanPagesToCharge('x'), 0);
});

test('invoiceOcrBudgetResponse 429', async () => {
  const res = invoiceOcrBudgetResponse({
    ok: false,
    scope: 'user_minute',
    retryAfterSec: 12,
  });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '12');
  const json = (await res.json()) as { success: boolean; code: string; scope: string };
  assert.equal(json.success, false);
  assert.equal(json.code, 'OCR_BUDGET_EXCEEDED');
  assert.equal(json.scope, 'user_minute');
});

test('size constants', () => {
  assert.equal(
    INVOICE_OCR_MAX_BASE64_CHARS_PER_PAGE,
    Math.ceil((INVOICE_PHOTO_MAX_BYTES * 4) / 3) + 64
  );
  assert.equal(INVOICE_OCR_MAX_REQUEST_BYTES, 16_262_144);
});

test('readBoundedJsonBody parses small body', async () => {
  const payload = JSON.stringify({ ok: true });
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
  const parsed = await readBoundedJsonBody({ headers: new Headers(), body });
  assert.deepEqual(parsed, { ok: true });
});

test('content-length over cap rejects without reading', async () => {
  let readerRequested = false;
  const body = {
    getReader() {
      readerRequested = true;
      return new ReadableStream().getReader();
    },
  } as unknown as ReadableStream;
  const headers = new Headers({ 'content-length': String(INVOICE_OCR_MAX_REQUEST_BYTES + 1) });
  await assert.rejects(
    () => readBoundedJsonBody({ headers, body }),
    InvoiceOcrBodyTooLargeError
  );
  assert.equal(readerRequested, false);
});

test('streamed body over cap cancelled early', async () => {
  let pullCount = 0;
  let cancelCalled = false;
  const chunk = new Uint8Array(400).fill(97);
  const body = new ReadableStream({
    pull(controller) {
      pullCount += 1;
      if (pullCount <= 10) controller.enqueue(chunk);
      else controller.close();
    },
    cancel() {
      cancelCalled = true;
    },
  });
  await assert.rejects(() => readBoundedJsonBody({ headers: new Headers(), body }, 1000), InvoiceOcrBodyTooLargeError);
  assert.equal(cancelCalled, true);
  assert.ok(pullCount <= 4);
});

test('invalid json throws SyntaxError', async () => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{'));
      controller.close();
    },
  });
  await assert.rejects(() => readBoundedJsonBody({ headers: new Headers(), body }), SyntaxError);
  await assert.rejects(() => readBoundedJsonBody({ headers: new Headers(), body: null }), SyntaxError);
});

test('multi-byte split across chunks', async () => {
  const text = 'é€😀';
  const json = JSON.stringify(text);
  const bytes = new TextEncoder().encode(json);
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 2));
      controller.enqueue(bytes.slice(2));
      controller.close();
    },
  });
  const parsed = await readBoundedJsonBody({ headers: new Headers(), body }, 1000);
  assert.equal(parsed, text);
});

test('page schemas cap imageBase64', () => {
  const cap = INVOICE_OCR_MAX_BASE64_CHARS_PER_PAGE;
  const over = 'a'.repeat(cap + 1);
  const atCap = 'a'.repeat(cap);
  const base = {
    clientScanId: '00000000-0000-4000-8000-000000000099',
    pageCount: 1,
    pages: [{ index: 1, imageBase64: over }],
  };
  assert.equal(invoicePageScanBodySchema.safeParse(base).success, false);
  assert.equal(
    invoicePageScanBodySchema.safeParse({ ...base, pages: [{ index: 1, imageBase64: atCap }] })
      .success,
    true
  );
  assert.equal(
    invoicePageRetryBodySchema.safeParse({
      retryPage: true,
      draftId: 'draft-1',
      page: { index: 1, imageBase64: over },
    }).success,
    false
  );
});