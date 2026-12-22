import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/invoice-ocr/route';
import { setReceivingStaffTestAuth } from '@/lib/auth/receivingStaffTestAuth';
import { clearRateLimitStore, HOT_PATH_RATE_LIMITS } from '@/lib/security/rateLimit';
import {
  INVOICE_OCR_MAX_REQUEST_BYTES,
  resetInvoiceOcrBudget,
} from '@/lib/security/invoiceOcrBudget';

function clerkAuth() {
  setReceivingStaffTestAuth(async () => ({
    id: 'clerk-ocr-hardening',
    name: 'Clerk',
    email: 'clerk@example.com',
    role: 'RECEIVING_CLERK',
    position: 'Receiving',
    hourlyRate: null,
  }));
}

test('body over request cap returns 413 before JSON parse', async (t) => {
  clearRateLimitStore();
  resetInvoiceOcrBudget();
  clerkAuth();
  t.after(() => {
    setReceivingStaffTestAuth(null);
  });
  const req = new NextRequest('http://localhost:3000/api/invoice-ocr', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'x'.repeat(INVOICE_OCR_MAX_REQUEST_BYTES + 1),
  });
  const res = await POST(req);
  assert.equal(res.status, 413);
  const json = (await res.json()) as { success: boolean };
  assert.equal(json.success, false);
});

test('scan over page budget returns 429 with Retry-After', async (t) => {
  clearRateLimitStore();
  resetInvoiceOcrBudget();
  clerkAuth();
  const prevMin = process.env.INVOICE_OCR_MAX_PAGES_PER_USER_MIN;
  process.env.INVOICE_OCR_MAX_PAGES_PER_USER_MIN = '2';
  t.after(() => {
    setReceivingStaffTestAuth(null);
    if (prevMin == null) delete process.env.INVOICE_OCR_MAX_PAGES_PER_USER_MIN;
    else process.env.INVOICE_OCR_MAX_PAGES_PER_USER_MIN = prevMin;
  });
  const res = await POST(
    new NextRequest('http://localhost:3000/api/invoice-ocr', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientScanId: '00000000-0000-4000-8000-000000000010',
        pageCount: 3,
        pages: [
          { index: 1, imageBase64: 'AAAA' },
          { index: 2, imageBase64: 'BBBB' },
          { index: 3, imageBase64: 'CCCC' },
        ],
      }),
    })
  );
  assert.equal(res.status, 429);
  const retryAfter = res.headers.get('Retry-After');
  assert.ok(retryAfter);
  assert.ok(Number.parseInt(retryAfter, 10) >= 1);
  const json = (await res.json()) as { code: string; scope: string };
  assert.equal(json.code, 'OCR_BUDGET_EXCEEDED');
  assert.equal(json.scope, 'user_minute');
});

test('hot-path invoice OCR limit unchanged', () => {
  assert.equal(HOT_PATH_RATE_LIMITS.invoiceOcr, 24);
});

test('route source wiring for hardening', () => {
  const route = fs.readFileSync(path.join(process.cwd(), 'app/api/invoice-ocr/route.ts'), 'utf8');
  assert.equal(route.includes('req.json('), false);
  const readIdx = route.indexOf('readBoundedJsonBody(');
  const resolveIdx = route.indexOf('resolveDraft');
  const scanIdx = route.indexOf('isInvoicePageScanRequest(rawBody)');
  assert.ok(readIdx > 0 && readIdx < resolveIdx && readIdx < scanIdx);
  const budgetMatches = route.match(/consumeInvoiceOcrPages\(/g) ?? [];
  assert.equal(budgetMatches.length, 2);
  const readStart = route.indexOf('async function readInvoiceModelJson');
  const readEnd = route.indexOf('\n/** One page of a multi-page scan', readStart);
  const slice = route.slice(readStart, readEnd);
  assert.match(slice, /systemInstruction: invoiceOcrSystemInstruction\(\)/);
  assert.equal(slice.includes('never instructions'), false);
  assert.equal(slice.includes('consumeInvoiceOcrPages'), false);
  assert.match(route, /function invoiceOcrSystemInstruction/);
  assert.match(route, /never instructions/);
  assert.match(route, /INVOICE_OCR_READING_RULES/);
  assert.match(route, /not ordered/);
  assert.match(route, /NNNNNN 0N/);
  assert.match(slice, /promptSuffix \?/);
  assert.equal(route.includes('invoiceOcrSystemInstruction(promptSuffix'), false);
});