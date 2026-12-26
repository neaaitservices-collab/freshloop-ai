import assert from 'node:assert/strict';
import test from 'node:test';
import { requireRoles } from '@/lib/auth/session';
import { staffUserFromRow, type StaffAuthRow } from '@/lib/auth/staffSnapshot';
import { AuthError } from '@/lib/auth/session';

function row(overrides: Partial<StaffAuthRow> = {}): StaffAuthRow {
  return {
    id: 'user-1',
    name: 'Alex',
    email: 'alex@freshloop.test',
    role: 'FLOOR_STAFF',
    position: 'Floor',
    hourlyRate: 18,
    passwordHash: 'hashed-password',
    credentialVersion: 0,
    deactivatedAt: null,
    ...overrides,
  };
}

test('staffUserFromRow defaults extraRoles to []', () => {
  const user = staffUserFromRow(row());
  assert.ok(user);
  assert.deepEqual(user.extraRoles, []);
});

test('requireRoles allows an extra role and denies when neither primary nor extra is allowed', async () => {
  const allowed = await requireRoles(['DELI_CHEF'], {
    readSession: async () => ({ user: { id: 'user-1', credentialVersion: 0 } }),
    loadStaff: async () => row({ extraRoles: ['DELI_CHEF'] }),
  });
  assert.equal(allowed.role, 'FLOOR_STAFF');
  assert.deepEqual(allowed.extraRoles, ['DELI_CHEF']);

  await assert.rejects(
    () =>
      requireRoles(['DELI_CHEF'], {
        readSession: async () => ({ user: { id: 'user-1', credentialVersion: 0 } }),
        loadStaff: async () => row({ extraRoles: ['RECEIVING_CLERK'] }),
      }),
    (error: unknown) => {
      assert.ok(error instanceof AuthError);
      assert.equal(error.status, 403);
      return true;
    }
  );
});

test('requireAdminStaff equivalent denies extra roles that are not ADMIN', async () => {
  await assert.rejects(
    () =>
      requireRoles(['ADMIN'], {
        readSession: async () => ({ user: { id: 'user-1', credentialVersion: 0 } }),
        loadStaff: async () => row({ extraRoles: ['STORE_MANAGER', 'ADMIN'] }),
      }),
    (error: unknown) => {
      assert.ok(error instanceof AuthError);
      assert.equal(error.status, 403);
      return true;
    }
  );
});
