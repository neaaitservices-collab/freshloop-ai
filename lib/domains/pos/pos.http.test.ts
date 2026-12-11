import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { GET as cronGet } from '@/app/api/cron/pos-sync/route';
import { GET as statusGet } from '@/app/api/admin/pos/status/route';
import { PATCH as patchMatch } from '@/app/api/admin/pos/matches/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { ROLES } from '@/lib/utils/roles';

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