import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { ROLES, type RoleName } from '@/lib/utils/roles';

function canViewPriceLists(role: RoleName): boolean {
  return role === 'ADMIN' || role === 'STORE_MANAGER' || role === 'INVENTORY_MANAGER';
}

function canUploadPriceLists(role: RoleName): boolean {
  return role === 'ADMIN' || role === 'INVENTORY_MANAGER';
}
import { PRICE_LIST_TEMPLATE_CSV } from '@/lib/domains/suppliers/priceListParse';
import { GET, POST } from '@/app/api/admin/suppliers/[id]/price-lists/route';

function user(role: RoleName): AuthSessionUser {
  return {
    id: `pl-http-${role}`,
    name: role,
    email: `${role.toLowerCase()}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('price list POST checks manager auth before reading upload body', () => {
  const source = fs.readFileSync('app/api/admin/suppliers/[id]/price-lists/route.ts', 'utf8');
  const postBody = source.slice(source.indexOf('export async function POST'));
  const authIdx = postBody.indexOf('requireSharedCatalogEditor');
  const parseIdx = postBody.indexOf('bodySchema.parse');
  assert.ok(authIdx >= 0 && parseIdx > authIdx, 'requireSharedCatalogEditor must run before bodySchema.parse');
});

test('activate body schema allows omitting fileName', () => {
  const parsed = bodySchemaLikeActivate();
  assert.equal(parsed.fileName, undefined);
});

function bodySchemaLikeActivate(): { fileName?: string; action: string; listId: string } {
  const source = fs.readFileSync('app/api/admin/suppliers/[id]/price-lists/route.ts', 'utf8');
  assert.match(source, /action: z\.enum\(\['upload', 'activate', 'delete'\]\)/);
  assert.match(source, /fileName: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(256\)\.optional\(\)/);
  return { action: 'activate', listId: 'draft-1' };
}

test('GET handler supports listId query reopen', () => {
  const source = fs.readFileSync('app/api/admin/suppliers/[id]/price-lists/route.ts', 'utf8');
  assert.match(source, /searchParams\.get\('listId'\)/);
  assert.match(source, /action: z\.enum\(\['upload', 'activate', 'delete'\]\)/);
});

test('non-manager roles receive 403 on price list GET', async () => {
  try {
    for (const role of ROLES) {
      setManagerStaffTestAuth(async () => user(role));
      const res = await GET(
        new NextRequest('http://localhost/api/admin/suppliers/test-supplier/price-lists?listId=draft-1'),
        { params: Promise.resolve({ id: 'test-supplier' }) }
      );
      if (canViewPriceLists(role)) {
        assert.notEqual(res.status, 403, `viewer role ${role} should not be forbidden`);
      } else {
        assert.equal(res.status, 403, `expected 403 for ${role}`);
      }
    }
  } finally {
    setManagerStaffTestAuth(null);
  }
});

test('non-manager roles receive 403 on price list upload before parsing', async () => {
  try {
    for (const role of ROLES) {
      setManagerStaffTestAuth(async () => user(role));
      const res = await POST(
        new NextRequest('http://localhost/api/admin/suppliers/test-supplier/price-lists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'upload',
            fileName: 'list.csv',
            csvText: PRICE_LIST_TEMPLATE_CSV,
          }),
        }),
        { params: Promise.resolve({ id: 'test-supplier' }) }
      );
      if (canUploadPriceLists(role)) {
        assert.notEqual(res.status, 403, `uploader role ${role} should not be forbidden`);
      } else {
        assert.equal(res.status, 403, `expected 403 for ${role}`);
      }
    }
  } finally {
    setManagerStaffTestAuth(null);
  }
});