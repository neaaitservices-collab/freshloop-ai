import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as cronGet } from '@/app/api/cron/pos-sync/route';
import { GET as statusGet } from '@/app/api/admin/pos/status/route';
import { PATCH as patchMatch } from '@/app/api/admin/pos/matches/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { ROLES } from '@/lib/utils/roles';

const hasDb = canRunDbIntegrationTests();

function staff(role: AuthSessionUser['role']): AuthSessionUser {
  return {
    id: `pos-http-${role}`,
    name: role,
    email: `${role}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('POS status and sync routes are owner-only', () => {
  const syncSource = readFileSync('app/api/admin/pos/sync/route.ts', 'utf8');
  const statusSource = readFileSync('app/api/admin/pos/status/route.ts', 'utf8');
  const matchesSource = readFileSync('app/api/admin/pos/matches/route.ts', 'utf8');
  assert.match(syncSource, /requireAdminStaff\(\)/);
  assert.match(statusSource, /requireAdminStaff\(\)/);
  assert.match(matchesSource, /requireAdminStaff\(\)/);
});

test('manager gets 403 on POS match PATCH', async () => {
  try {
    for (const role of ROLES) {
      setAdminStaffTestAuth(async () => staff(role));
      const res = await patchMatch(
        new NextRequest('http://localhost/api/admin/pos/matches', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ matchId: 'm-1', productId: 'p-1' }),
        })
      );
      if (role === 'ADMIN') assert.notEqual(res.status, 403, role);
      else assert.equal(res.status, 403, role);
    }
  } finally {
    setAdminStaffTestAuth(null);
  }
});

test('owner can load POS status via admin test auth', async () => {
  setAdminStaffTestAuth(async () => staff('ADMIN'));
  const res = await statusGet();
  setAdminStaffTestAuth(null);
  assert.equal(res.status, 200);
});

test('POS cron rejects a missing secret', async () => {
  const prev = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'cron-test-secret';
  try {
    const bad = await cronGet(new NextRequest('http://localhost/api/cron/pos-sync'));
    assert.equal(bad.status, 401);
    const ok = await cronGet(
      new NextRequest('http://localhost/api/cron/pos-sync', {
        headers: { authorization: 'Bearer cron-test-secret' },
      })
    );
    assert.notEqual(ok.status, 401);
  } finally {
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  }
});

test('POS cron single-store path uses the P2022-safe Square connection reader', () => {
  const cronSource = readFileSync('app/api/cron/pos-sync/route.ts', 'utf8');
  assert.match(cronSource, /getStoreSquareConnection\(storeId\)/);
  assert.doesNotMatch(cronSource, /prisma\.posConnection\.findUnique/);
});

test('POS cron single-store path stays up when last_sync_error columns are absent', { skip: !hasDb }, async (t) => {
  const prev = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'cron-test-secret';
  t.after(async () => {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "pos_connections" ADD COLUMN IF NOT EXISTS "last_sync_error" TEXT, ADD COLUMN IF NOT EXISTS "last_sync_error_at" TIMESTAMPTZ(3)'
    );
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  });

  await prisma.$executeRawUnsafe('ALTER TABLE "pos_connections" DROP COLUMN IF EXISTS "last_sync_error"');
  await prisma.$executeRawUnsafe('ALTER TABLE "pos_connections" DROP COLUMN IF EXISTS "last_sync_error_at"');

  try {
    const res = await cronGet(
      new NextRequest('http://localhost/api/cron/pos-sync', {
        headers: { authorization: 'Bearer cron-test-secret' },
      })
    );
    const body = await res.text();
    assert.equal(body.includes('last_sync_error'), false);
    assert.notEqual(res.status, 500);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    assert.equal(message.includes('last_sync_error'), false);
    assert.equal(message.includes('P2022'), false);
    throw error;
  }
});