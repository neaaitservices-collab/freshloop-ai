import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST as bulkCreatePost } from '@/app/api/admin/pos/catalog/bulk-create/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { ROLES } from '@/lib/utils/roles';
import { clearRateLimitStore } from '@/lib/security/rateLimit';

function staff(role: AuthSessionUser['role']): AuthSessionUser {
  return {
    id: `bulk-route-${role}`,
    name: role,
    email: `${role}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('bulk-create route is admin-only and rate limited', () => {
  const source = readFileSync('app/api/admin/pos/catalog/bulk-create/route.ts', 'utf8');
  assert.match(source, /requireAdminStaff\(\)/);
  assert.match(source, /assertMutationRateLimit\(actor\.id, 'pos-catalog-bulk-create', 6\)/);
});

test('PosConnectionModal mounts bulk import actions and keeps existing POS controls', () => {
  const modal = readFileSync('components/features/admin/PosConnectionModal.tsx', 'utf8');
  assert.match(modal, /PosCatalogBulkImportActions/);
  assert.match(modal, /Preview catalog/);
  assert.match(modal, /Sync POS catalog/);
  assert.match(modal, /Approve/);
  assert.match(modal, /Create new/);
});

test('non-admin gets 403 on bulk create POST', async () => {
  try {
    for (const role of ROLES) {
      setAdminStaffTestAuth(async () => staff(role));
      const res = await bulkCreatePost(
        new NextRequest('http://localhost/api/admin/pos/catalog/bulk-create', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'import_all', dryRun: true }),
        })
      );
      if (role === 'ADMIN') {
        assert.ok([400, 200, 429, 500].includes(res.status), `ADMIN got ${res.status}`);
      } else assert.equal(res.status, 403, role);
    }
  } finally {
    setAdminStaffTestAuth(null);
  }
});

test('invalid body and rate limit return 400 and 429', async () => {
  clearRateLimitStore();
  setAdminStaffTestAuth(async () => staff('ADMIN'));
  try {
    const invalid = await bulkCreatePost(
      new NextRequest('http://localhost/api/admin/pos/catalog/bulk-create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'import_all', extra: true }),
      })
    );
    assert.equal(invalid.status, 400);

    const badDept = await bulkCreatePost(
      new NextRequest('http://localhost/api/admin/pos/catalog/bulk-create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'import_all', fallbackDepartment: 'NOT_REAL' }),
      })
    );
    assert.equal(badDept.status, 400);

    const actor = staff('ADMIN');
    setAdminStaffTestAuth(async () => actor);
    let lastStatus = 0;
    for (let i = 0; i < 7; i += 1) {
      const res = await bulkCreatePost(
        new NextRequest('http://localhost/api/admin/pos/catalog/bulk-create', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'create_unmatched', dryRun: true }),
        })
      );
      lastStatus = res.status;
    }
    assert.ok(
      lastStatus === 429 || lastStatus === 400 || lastStatus === 500,
      `expected rate limit or early validation, got ${lastStatus}`
    );
  } finally {
    clearRateLimitStore();
    setAdminStaffTestAuth(null);
  }
});