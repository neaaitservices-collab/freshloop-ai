import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as allStoresGet } from '@/app/api/admin/stats/all-stores/route';
import { GET as activeGet, POST as activePost } from '@/app/api/admin/stores/active/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

function user(role: AuthSessionUser['role']): AuthSessionUser {
  return {
    id: `stats-scope-${role}`,
    name: role,
    email: `${role}@stats-scope.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('source: switcher All stores only with 2+ stores; AdminStats panel guard', () => {
  const switcher = fs.readFileSync('components/features/admin/AdminStoreSwitcher.tsx', 'utf8');
  assert.match(switcher, /stores\.length >= 2/);
  assert.match(switcher, /All stores/);
  const stats = fs.readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.match(stats, /AllStoresStatsPanel/);
  assert.match(stats, /adminStatsScope === 'all'/);
  assert.match(stats, /adminStoreCount >= 2/);
});

test('GET /api/admin/stats/all-stores forbids non-admin', async () => {
  setAdminStaffTestAuth(async () => user('STORE_MANAGER'));
  const res = await allStoresGet(new NextRequest('http://localhost/api/admin/stats/all-stores?preset=day'));
  assert.equal(res.status, 403);
  setAdminStaffTestAuth(null);
});

test('active store POST accepts all for admin and rejects unknown uuid', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('DATABASE_URL not available');
    return;
  }
  setAdminStaffTestAuth(async () => user('ADMIN'));
  const allRes = await activePost(
    new NextRequest('http://localhost/api/admin/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: 'all' }),
    })
  );
  assert.equal(allRes.status, 200);
  const allJson = (await allRes.json()) as { statsScope?: string };
  assert.equal(allJson.statsScope, 'all');

  const bad = await activePost(
    new NextRequest('http://localhost/api/admin/stores/active', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeId: '00000000-0000-0000-0000-000000000099' }),
    })
  );
  assert.equal(bad.status, 400);

  const getRes = await activeGet();
  assert.equal(getRes.status, 200);
  const getJson = (await getRes.json()) as { statsScope?: string };
  assert.ok(getJson.statsScope === 'all' || typeof getJson.statsScope === 'string');
  setAdminStaffTestAuth(null);
});

test('GET /api/admin/stats/all-stores 200 for admin with range', async (t) => {
  if (!canRunDbIntegrationTests()) {
    t.skip('DATABASE_URL not available');
    return;
  }
  setAdminStaffTestAuth(async () => user('ADMIN'));
  const res = await allStoresGet(new NextRequest('http://localhost/api/admin/stats/all-stores?preset=day'));
  assert.equal(res.status, 200);
  const json = (await res.json()) as { success?: boolean; stores?: unknown[]; total?: { name?: string } };
  assert.equal(json.success, true);
  assert.ok(Array.isArray(json.stores));
  assert.equal(json.total?.name, 'Total');
  setAdminStaffTestAuth(null);
  await prisma.$disconnect().catch(() => undefined);
});