import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { isManager, ROLES, type RoleName } from '@/lib/utils/roles';
import { PRICE_LIST_TEMPLATE_CSV } from '@/lib/domains/suppliers/priceListParse';
import { POST } from '@/app/api/admin/suppliers/[id]/price-lists/route';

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
  const authIdx = postBody.indexOf('requireManagerStaff');
  const parseIdx = postBody.indexOf('bodySchema.parse');
  assert.ok(authIdx >= 0 && parseIdx > authIdx, 'requireManagerStaff must run before bodySchema.parse');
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
      if (isManager(role)) {
        assert.notEqual(res.status, 403, `manager role ${role} should not be forbidden`);
      } else {
        assert.equal(res.status, 403, `expected 403 for ${role}`);
      }
    }
  } finally {
    setManagerStaffTestAuth(null);
  }
});