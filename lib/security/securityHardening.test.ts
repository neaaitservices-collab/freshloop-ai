import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { NextRequest } from 'next/server';
import { POST as postForgotPassword } from '@/app/api/auth/forgot-password/route';
import { POST as postSquareWebhook } from '@/app/api/webhooks/pos/square/route';
import { sendStaffEmail } from '@/lib/auth/sendStaffEmail';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPasswordConstantTime,
} from '@/lib/auth/password';
import {
  MAX_PRICE_LIST_ROWS,
  MAX_XLSX_BYTES,
  parsePriceListCsv,
  parsePriceListUpload,
  parsePriceListXlsx,
} from '@/lib/domains/suppliers/priceListParse';
import { escapeHtml } from '@/lib/security/escapeHtml';
import {
  clearRateLimitStore,
  HOT_PATH_RATE_LIMITS,
} from '@/lib/security/rateLimit';
import nextConfig from '../../next.config';
import { prisma } from '@/lib/db/prisma';
import bcrypt from 'bcryptjs';

process.env.DATABASE_URL ??= 'postgresql://user:pass@127.0.0.1:1/freshloop_unused';
process.env.DIRECT_URL ??= process.env.DATABASE_URL;

const GENERIC_OK =
  'If that email is registered, we sent a link to reset your password. Check your inbox.';

test('escapeHtml escapes dangerous characters and leaves safe strings unchanged', () => {
  assert.equal(escapeHtml('Tom & Jerry'), 'Tom &amp; Jerry');
  assert.equal(escapeHtml('<script>'), '&lt;script&gt;');
  assert.equal(escapeHtml('"quoted"'), '&quot;quoted&quot;');
  assert.equal(escapeHtml("it's"), 'it&#39;s');
  assert.equal(escapeHtml('plain text'), 'plain text');
});

test('parsePriceListXlsx parses multi-row workbook with formula and blank rows', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Prices');
  sheet.addRow(['Supplier SKU', 'Product name', 'Pack', 'Unit cost', 'Unit']);
  sheet.addRow([]);
  sheet.addRow(['SKU-1', 'Banana', 'bunch', 1.25, 'units']);
  sheet.getCell('D4').value = { formula: '1+1', result: 2 };
  sheet.getCell('B4').value = 'Berry';
  sheet.addRow(['SKU-2', 'Cherry', 'pint', 3, 'units']);
  const buffer = Buffer.from(await book.xlsx.writeBuffer());
  const rows = await parsePriceListXlsx(buffer);
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.line, 3);
  assert.equal(rows[0]?.rawName, 'Banana');
  assert.equal(rows[1]?.line, 4);
  assert.equal(rows[1]?.rawName, 'Berry');
  assert.equal(rows[1]?.unitCost, 2);
  assert.equal(rows[2]?.rawName, 'Cherry');
});

test('parsePriceListXlsx rejects buffers larger than MAX_XLSX_BYTES', async () => {
  const oversized = Buffer.alloc(MAX_XLSX_BYTES + 1);
  await assert.rejects(
    () => parsePriceListXlsx(oversized),
    /exceeds the 5 MB limit/
  );
});

test('parsePriceListXlsx rejects workbooks with more than MAX_PRICE_LIST_ROWS rows', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Huge');
  sheet.addRow(['Supplier SKU', 'Product name', 'Pack', 'Unit cost', 'Unit']);
  for (let i = 0; i < MAX_PRICE_LIST_ROWS; i += 1) {
    sheet.addRow([`SKU-${i}`, `Item ${i}`, '1', '1', 'units']);
  }
  const buffer = Buffer.from(await book.xlsx.writeBuffer());
  await assert.rejects(
    () => parsePriceListXlsx(buffer),
    /exceeds the maximum of 5000 rows/
  );
});

test('parsePriceListUpload rejects legacy .xls files', async () => {
  await assert.rejects(
    () =>
      parsePriceListUpload({
        fileName: 'vendor.xls',
        fileBase64: Buffer.from('legacy').toString('base64'),
      }),
    /\.xlsx or \.csv/
  );
});

test('parsePriceListCsv rejects CSVs with more than MAX_PRICE_LIST_ROWS data rows', () => {
  const header = 'Supplier SKU,Product name,Pack,Unit cost,Unit\n';
  const dataRow = 'SKU,Item,pack,1,units\n';
  const csv = header + dataRow.repeat(MAX_PRICE_LIST_ROWS + 1);
  assert.throws(() => parsePriceListCsv(csv), /exceeds the maximum of 5000 rows/);
});

test('verifyPasswordConstantTime returns false for null and undefined hashes', async () => {
  assert.equal(await verifyPasswordConstantTime('password', null), false);
  assert.equal(await verifyPasswordConstantTime('password', undefined), false);
  const compared = await bcrypt.compare('any-input', DUMMY_PASSWORD_HASH);
  assert.equal(compared, false);
});

test('verifyPasswordConstantTime matches hashPassword and rejects wrong passwords', async () => {
  const plain = 'hardening-test-secret';
  const hash = await hashPassword(plain);
  assert.equal(await verifyPasswordConstantTime(plain, hash), true);
  assert.equal(await verifyPasswordConstantTime('wrong', hash), false);
});

test('sendStaffEmail HTML-escapes input.text in the default pre fallback', async (t) => {
  const previousKey = process.env.RESEND_API_KEY;
  const previousFetch = globalThis.fetch;
  let capturedHtml = '';
  process.env.RESEND_API_KEY = 're_test_key';
  globalThis.fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { html?: string };
    capturedHtml = body.html ?? '';
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
  });

  await sendStaffEmail({
    to: 'staff@freshloop.test',
    subject: 'Test',
    text: '<img onerror=alert(1)>',
  });
  assert.match(capturedHtml, /&lt;img onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(capturedHtml, /<img onerror/);
});

test('sendStaffEmail sends explicit input.html unchanged', async (t) => {
  const previousKey = process.env.RESEND_API_KEY;
  const previousFetch = globalThis.fetch;
  let capturedHtml = '';
  const explicit = '<p>Custom <b>html</b></p>';
  process.env.RESEND_API_KEY = 're_test_key';
  globalThis.fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { html?: string };
    capturedHtml = body.html ?? '';
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
  });

  await sendStaffEmail({
    to: 'staff@freshloop.test',
    subject: 'Test',
    text: 'plain',
    html: explicit,
  });
  assert.equal(capturedHtml, explicit);
});

test('forgot-password returns GENERIC_OK outside development when RESEND_API_KEY is unset', async (t) => {
  type MutableEnv = { NODE_ENV?: string; RESEND_API_KEY?: string };
  const env = process.env as MutableEnv;
  const previousKey = env.RESEND_API_KEY;
  const previousNode = env.NODE_ENV;
  delete env.RESEND_API_KEY;
  env.NODE_ENV = 'production';

  const users = [
    {
      id: 'floor-1',
      email: 'floor@freshloop.test',
      name: 'Floor',
      role: 'FLOOR_STAFF' as const,
      deactivatedAt: null,
      passwordHash: 'hash',
      credentialVersion: 1,
    },
  ];
  const tokenRows: { identifier: string; token: string; expires: Date }[] = [];
  const originalFindUnique = prisma.user.findUnique;
  const originalTokenDelete = prisma.verificationToken.deleteMany;
  const originalTokenCreate = prisma.verificationToken.create;

  prisma.user.findUnique = (async (args: { where: { email?: string } }) => {
    if (args.where.email) return users.find((u) => u.email === args.where.email) ?? null;
    return null;
  }) as unknown as typeof originalFindUnique;

  prisma.verificationToken.deleteMany = (async () => ({
    count: 0,
  })) as unknown as typeof originalTokenDelete;
  prisma.verificationToken.create = (async (args: {
    data: { identifier: string; token: string; expires: Date };
  }) => {
    tokenRows.push(args.data);
    return args.data;
  }) as unknown as typeof originalTokenCreate;

  t.after(() => {
    prisma.user.findUnique = originalFindUnique;
    prisma.verificationToken.deleteMany = originalTokenDelete;
    prisma.verificationToken.create = originalTokenCreate;
    if (previousKey === undefined) delete env.RESEND_API_KEY;
    else env.RESEND_API_KEY = previousKey;
    if (previousNode === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previousNode;
  });

  const response = await postForgotPassword(
    new NextRequest('http://localhost/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.55' },
      body: JSON.stringify({ email: 'floor@freshloop.test' }),
    })
  );
  const body = (await response.json()) as { message?: string; devResetLink?: string };
  assert.equal(response.status, 200);
  assert.equal(body.message, GENERIC_OK);
  assert.equal(body.devResetLink, undefined);
});

test('next.config CSP img-src allows Supabase and externalizes exceljs', () => {
  const csp = nextConfig.headers?.();
  assert.ok(typeof csp === 'object' && csp !== null && 'then' in csp);
  return Promise.resolve(csp).then((resolved) => {
    const headers = resolved[0]?.headers ?? [];
    const reportOnly = headers.find((h) => h.key === 'Content-Security-Policy-Report-Only');
    assert.ok(reportOnly?.value.includes('img-src'));
    assert.match(reportOnly?.value ?? '', /https:\/\/\*\.supabase\.co/);
    assert.ok(nextConfig.serverExternalPackages?.includes('exceljs'));
  });
});

test('Square webhook returns 503 when notification URL is unset despite forwarded host', async () => {
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = 'test-key';
  delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  try {
    const res = await postSquareWebhook(
      new NextRequest('https://spoofed.example/api/webhooks/pos/square', {
        method: 'POST',
        body: '{}',
        headers: {
          'x-forwarded-host': 'spoofed.example',
          'x-forwarded-proto': 'https',
        },
      })
    );
    assert.equal(res.status, 503);
  } finally {
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  }
});

test('Square webhook returns 429 when posWebhook hot-path limit is exceeded', async (t) => {
  const testIp = '203.0.113.200';
  const prevKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  const prevUrl = process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
  delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
  clearRateLimitStore();
  t.after(() => {
    clearRateLimitStore();
    if (prevKey === undefined) delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY;
    else process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.SQUARE_WEBHOOK_NOTIFICATION_URL;
    else process.env.SQUARE_WEBHOOK_NOTIFICATION_URL = prevUrl;
  });

  const limit = HOT_PATH_RATE_LIMITS.posWebhook;
  for (let i = 0; i < limit; i += 1) {
    const res = await postSquareWebhook(
      new NextRequest('http://localhost/api/webhooks/pos/square', {
        method: 'POST',
        body: '{}',
        headers: { 'x-forwarded-for': testIp },
      })
    );
    assert.equal(res.status, 503);
  }
  const limited = await postSquareWebhook(
    new NextRequest('http://localhost/api/webhooks/pos/square', {
      method: 'POST',
      body: '{}',
      headers: { 'x-forwarded-for': testIp },
    })
  );
  assert.equal(limited.status, 429);
});