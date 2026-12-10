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

test('label logo routes require owner before reading upload body', async () => {
  const source = fs.readFileSync('app/api/admin/settings/label-logo/route.ts', 'utf8');
  const postBody = source.slice(source.indexOf('export async function POST'));
  const formIdx = postBody.indexOf('formData');
  const authIdx = postBody.indexOf('requireAdminStaff');
  assert.ok(authIdx >= 0 && formIdx > authIdx, 'requireAdminStaff must run before formData');
  assert.match(postBody, /replaceStoreLogoUpload/);

  try {
    for (const role of ROLES) {
      setManagerStaffTestAuth(null);
      setAdminStaffTestAuth(async () => user(role));
      const blockedPost = await POST(
        new NextRequest('http://localhost/api/admin/settings/label-logo', { method: 'POST' })
      );
      const blockedDelete = await DELETE();
      if (role !== 'ADMIN') {
        assert.equal(blockedPost.status, 403, `POST ${role}`);
        assert.equal(blockedDelete.status, 403, `DELETE ${role}`);
      }
    }
  } finally {
    setManagerStaffTestAuth(null);
    setAdminStaffTestAuth(null);
  }
});