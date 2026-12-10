import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { DELETE, POST } from '@/app/api/admin/settings/label-logo/route';
import { setAdminStaffTestAuth } from '@/lib/auth/adminStaffTestAuth';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { ROLES, type RoleName } from '@/lib/utils/roles';

function user(role: RoleName): AuthSessionUser {
  return {
    id: `label-logo-${role}`,
    name: role,
    email: `${role.toLowerCase()}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('label logo routes require admin', async () => {
  const source = fs.readFileSync('app/api/admin/settings/label-logo/route.ts', 'utf8');
  assert.match(source, /requireAdminStaff\(\)/);

  for (const role of ROLES) {
    setManagerStaffTestAuth(async () => user(role));
    const blockedPost = await POST(
      new NextRequest('http://localhost/api/admin/settings/label-logo', { method: 'POST' })
    );
    setAdminStaffTestAuth(async () => user(role));
    const blockedDelete = await DELETE(
      new NextRequest('http://localhost/api/admin/settings/label-logo', { method: 'DELETE' })
    );
    if (role !== 'ADMIN') {
      assert.equal(blockedPost.status, 403, `POST ${role}`);
      assert.equal(blockedDelete.status, 403, `DELETE ${role}`);
    }
  }
});