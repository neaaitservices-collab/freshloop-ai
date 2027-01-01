import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { InventoryLocation } from '@prisma/client';
import { GET as getCountReportPdfRoute } from '@/app/api/count-sessions/[id]/report/pdf/route';
import { POST as postCountReportEmailRoute } from '@/app/api/count-sessions/[id]/report/email/route';
import { AuthError } from '@/lib/auth/session';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import {
  createCountSession,
  submitCountSession,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import { loadCountReportData } from '@/lib/domains/inventory/countSessions/countReportData';
import { COUNT_REPORT_PDF_MAX_BYTES } from '@/lib/domains/inventory/countSessions/countReportPdf';
import {
  COUNT_REPORT_EMAIL_TIMEOUT_MS,
  resolveCountReportRecipients,
  sendCountReportEmail,
} from '@/lib/domains/inventory/countSessions/sendCountReportEmail';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import {
  deleteCountApproveIdempotencyForSessionIds,
  ensureCountSessionsFixtureStore,
} from '@/lib/domains/inventory/countSessions/testStoreFixture';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function user(role: AuthSessionUser['role'], id: string): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('recipient validation uses default, typed override, and comma lists', () => {
  assert.deepEqual(
    resolveCountReportRecipients({ defaultEmail: 'saved@store.test' }),
    { ok: true, recipients: ['saved@store.test'] }
  );
  assert.deepEqual(
    resolveCountReportRecipients({
      to: 'typed@store.test',
      defaultEmail: 'saved@store.test',
    }),
    { ok: true, recipients: ['typed@store.test'] }
  );
  const five = resolveCountReportRecipients({
    to: 'a@store.test, b@store.test; c@store.test, d@store.test, e@store.test',
    defaultEmail: null,
  });
  assert.equal(five.ok, true);
  if (five.ok) assert.equal(five.recipients.length, 5);

  const tooMany = resolveCountReportRecipients({
    to: 'a@store.test, b@store.test, c@store.test, d@store.test, e@store.test, f@store.test',
    defaultEmail: null,
  });
  assert.equal(tooMany.ok, false);

  const invalid = resolveCountReportRecipients({
    to: 'not-an-email',
    defaultEmail: 'saved@store.test',
  });
  assert.equal(invalid.ok, false);

  const empty = resolveCountReportRecipients({ defaultEmail: null });
  assert.equal(empty.ok, false);
});

test('missing RESEND_API_KEY returns EMAIL_NOT_CONFIGURED', async () => {
  const previous = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const result = await sendCountReportEmail({
      defaultEmail: 'saved@store.test',
      subject: 'Physical Count Report - Full store - 2027-01-01',
      text: 'body',
      html: '<p>body</p>',
      filename: 'physical-count-report-full-store-2027-01-01.pdf',
      pdfBytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    });
    assert.deepEqual(result, {
      ok: false,
      code: 'EMAIL_NOT_CONFIGURED',
      error: "Email isn't set up.",
    });
  } finally {
    if (previous === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previous;
  }
});

test('sendCountReportEmail posts Resend payload with PDF attachment and subject', async () => {
  const previous = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_test_key';
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  try {
    const result = await sendCountReportEmail({
      to: 'buyer@store.test',
      defaultEmail: null,
      subject: 'Physical Count Report - Produce - 2027-01-01',
      text: 'Loss: -$1.00 | Gain: $0.00 | Net: -$1.00',
      html: '<p>summary</p>',
      filename: 'physical-count-report-produce-2027-01-01.pdf',
      pdfBytes: new Uint8Array(Buffer.from('%PDF-1.4 test')),
      fetchImpl: async (url, init) => {
        assert.ok(init?.signal);
        calls.push({
          url: String(url),
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
      },
    });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, 'https://api.resend.com/emails');
    assert.equal(calls[0]?.body.subject, 'Physical Count Report - Produce - 2027-01-01');
    assert.deepEqual(calls[0]?.body.to, ['buyer@store.test']);
    const attachments = calls[0]?.body.attachments as Array<{
      filename: string;
      content: string;
      content_type: string;
    }>;
    assert.equal(attachments[0]?.filename, 'physical-count-report-produce-2027-01-01.pdf');
    assert.equal(attachments[0]?.content_type, 'application/pdf');
    assert.equal(Buffer.from(attachments[0]?.content ?? '', 'base64').subarray(0, 5).toString(), '%PDF-');
  } finally {
    if (previous === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previous;
  }
});

test('sendCountReportEmail hides raw Resend errors and times out', async () => {
  const previous = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_test_key';
  try {
    const failed = await sendCountReportEmail({
      defaultEmail: 'saved@store.test',
      subject: 'Physical Count Report - Full store - 2027-01-01',
      text: 'body',
      html: '<p>body</p>',
      filename: 'physical-count-report-full-store-2027-01-01.pdf',
      pdfBytes: new Uint8Array(Buffer.from('%PDF-1.4')),
      fetchImpl: async () => new Response('secret-resend-detail-xyz', { status: 500 }),
    });
    assert.equal(failed.ok, false);
    if (!failed.ok) {
      assert.equal(failed.code, 'EMAIL_SEND_FAILED');
      assert.equal(failed.error, 'Could not send the count report.');
      assert.doesNotMatch(failed.error, /secret-resend-detail-xyz/);
    }

    const oversized = await sendCountReportEmail({
      defaultEmail: 'saved@store.test',
      subject: 'Physical Count Report - Full store - 2027-01-01',
      text: 'body',
      html: '<p>body</p>',
      filename: 'physical-count-report-full-store-2027-01-01.pdf',
      pdfBytes: new Uint8Array(COUNT_REPORT_PDF_MAX_BYTES + 1),
    });
    assert.equal(oversized.ok, false);
    if (!oversized.ok) assert.equal(oversized.code, 'PDF_TOO_LARGE');
    assert.equal(COUNT_REPORT_EMAIL_TIMEOUT_MS, 15_000);
  } finally {
    if (previous === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previous;
  }
});

test('full-store email subject helper stays stable', async () => {
  const previous = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_test_key';
  let subject = '';
  try {
    await sendCountReportEmail({
      defaultEmail: 'saved@store.test',
      subject: 'Physical Count Report - Full store - 2027-01-01',
      text: 'body',
      html: '<p>body</p>',
      filename: 'physical-count-report-full-store-2027-01-01.pdf',
      pdfBytes: new Uint8Array(Buffer.from('%PDF-1.4')),
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { subject?: string };
        subject = body.subject ?? '';
        return new Response('{}', { status: 200 });
      },
    });
    assert.equal(subject, 'Physical Count Report - Full store - 2027-01-01');
  } finally {
    if (previous === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previous;
  }
});

async function seedSubmittedSession(stamp: string, managerId: string) {
  const product = await prisma.product.create({
    data: {
      name: `Report sku ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 2,
      retailPrice: 4,
      catalogActive: true,
    },
  });
  const session = await createCountSession({ actorId: managerId, scopeDepartment: 'PRODUCE' });
  await upsertCountLine({
    sessionId: session.id,
    actorId: managerId,
    productId: product.id,
    location: InventoryLocation.Retail_Floor,
    quantity: 3,
    unit: 'units',
  });
  return { product, session };
}

test('count report routes require inventory manager staff', () => {
  const pdf = readFileSync('app/api/count-sessions/[id]/report/pdf/route.ts', 'utf8');
  const email = readFileSync('app/api/count-sessions/[id]/report/email/route.ts', 'utf8');
  assert.match(pdf, /requireInventoryManagerStaff\(\)/);
  assert.match(email, /requireInventoryManagerStaff\(\)/);
  assert.match(email, /assertMutationRateLimit\(actor\.id, 'countReportEmail', 12\)/);
  assert.match(pdf, /assertMutationRateLimit\(actor\.id, 'countReportPdf', 30\)/);
  assert.match(pdf, /export const maxDuration = 60/);
  assert.match(email, /export const maxDuration = 60/);
  assert.ok(pdf.indexOf('requireInventoryManagerStaff') < pdf.indexOf('assertMutationRateLimit'));
});

test('count report routes enforce auth, draft status, and submitted/approved access', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}`;
  const managerId = `report-mgr-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));

  const { product, session } = await seedSubmittedSession(stamp, managerId);
  const draftParams = { params: Promise.resolve({ id: session.id }) };

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await deleteCountApproveIdempotencyForSessionIds([session.id]);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  setManagerStaffTestAuth(async () => {
    throw new AuthError('Unauthorized — sign in required.', 401);
  });
  const unauthPdf = await getCountReportPdfRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/pdf`),
    draftParams
  );
  assert.equal(unauthPdf.status, 401);
  const unauthEmail = await postCountReportEmailRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'buyer@store.test' }),
    }),
    draftParams
  );
  assert.equal(unauthEmail.status, 401);

  setManagerStaffTestAuth(async () => user('FLOOR_STAFF', `floor-${stamp}`));
  const forbiddenPdf = await getCountReportPdfRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/pdf`),
    draftParams
  );
  assert.equal(forbiddenPdf.status, 403);

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));
  const draftPdf = await getCountReportPdfRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/pdf`),
    draftParams
  );
  assert.equal(draftPdf.status, 409);
  const draftEmail = await postCountReportEmailRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'buyer@store.test' }),
    }),
    draftParams
  );
  assert.equal(draftEmail.status, 409);

  await submitCountSession({ sessionId: session.id, actorId: managerId });

  const submittedPdf = await getCountReportPdfRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/pdf`),
    draftParams
  );
  assert.equal(submittedPdf.status, 200);
  assert.equal(submittedPdf.headers.get('Content-Type'), 'application/pdf');
  const pdfBytes = Buffer.from(await submittedPdf.arrayBuffer());
  assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');

  const previousKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  const missingKey = await postCountReportEmailRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'buyer@store.test' }),
    }),
    draftParams
  );
  assert.equal(missingKey.status, 503);
  const missingJson = (await missingKey.json()) as { error?: string };
  assert.equal(missingJson.error, "Email isn't set up.");
  if (previousKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = previousKey;

  await approveCountSession({
    sessionId: session.id,
    actorId: `approver-${stamp}`,
    actorRole: 'ADMIN',
  });
  const approvedPdf = await getCountReportPdfRoute(
    new NextRequest(`http://localhost/api/count-sessions/${session.id}/report/pdf`),
    draftParams
  );
  assert.equal(approvedPdf.status, 200);
});

test('loadCountReportData uses the session store email, not another store', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const fixture = await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}`;
  const managerId = `report-store-${stamp}`;
  setManagerStaffTestAuth(async () => user('STORE_MANAGER', managerId));

  const otherStore = await prisma.store.create({
    data: { slug: `report-other-${stamp}`, name: `Other store ${stamp}` },
  });
  const fixtureSetting = await prisma.storeSetting.create({
    data: {
      storeId: fixture.id,
      storeName: `Fixture ${stamp}`,
      countReportEmail: 'fixture-store@store.test',
    },
  });
  const otherSetting = await prisma.storeSetting.create({
    data: {
      storeId: otherStore.id,
      storeName: `Other ${stamp}`,
      countReportEmail: 'other-store@store.test',
    },
  });

  const { product, session } = await seedSubmittedSession(stamp, managerId);
  await submitCountSession({ sessionId: session.id, actorId: managerId });

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.storeSetting.deleteMany({
      where: { id: { in: [fixtureSetting.id, otherSetting.id] } },
    }).catch(() => undefined);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: managerId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: otherStore.id } }).catch(() => undefined);
  });

  const loaded = await prisma.countSession.findUnique({
    where: { id: session.id },
    select: { storeId: true },
  });
  assert.equal(loaded?.storeId, fixture.id);
  const data = await loadCountReportData(session.id);
  assert.equal(data.countReportEmail, 'fixture-store@store.test');
  assert.notEqual(data.countReportEmail, 'other-store@store.test');
});
