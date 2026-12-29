import assert from 'node:assert/strict';
import test from 'node:test';
import { requireRecipeEditor } from '@/lib/auth/guardRoute';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { AuthError } from '@/lib/auth/session';
import { canEditProductionBom } from '@/lib/auth/staffCapabilities';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import type { RoleName } from '@/lib/utils/roles';

function user(role: RoleName, extraRoles: RoleName[] = []): AuthSessionUser {
  return {
    id: `recipe-editor-${role}`,
    name: 'Recipe Editor',
    email: `${role.toLowerCase()}@freshloop.test`,
    role,
    position: 'Staff',
    hourlyRate: null,
    extraRoles,
  };
}

test.afterEach(() => {
  setManagerStaffTestAuth(null);
});

test('ADMIN, STORE_MANAGER, and DELI_CHEF can create or edit recipes and BOMs', async () => {
  for (const role of ['ADMIN', 'STORE_MANAGER', 'DELI_CHEF'] as const) {
    setManagerStaffTestAuth(async () => user(role));
    const actor = await requireRecipeEditor();
    assert.equal(actor.role, role);
    assert.equal(canEditProductionBom(role), true, role);
    assert.equal(
      canEditProductionBom(role, { role, extraRoles: [] }),
      true,
      `${role} subject`
    );
  }
});

test('PRODUCTION_STAFF, FLOOR_STAFF, RECEIVING_CLERK, and INVENTORY_MANAGER cannot edit recipes or BOMs', async () => {
  for (const role of [
    'PRODUCTION_STAFF',
    'FLOOR_STAFF',
    'RECEIVING_CLERK',
    'INVENTORY_MANAGER',
  ] as const) {
    setManagerStaffTestAuth(async () => user(role));
    await assert.rejects(
      () => requireRecipeEditor(),
      (error: unknown) => error instanceof AuthError && error.status === 403,
      role
    );
    assert.equal(canEditProductionBom(role), false, role);
    assert.equal(
      canEditProductionBom(role, { role, extraRoles: [] }),
      false,
      `${role} subject`
    );
  }
});

test('an extra recipe-editor role via hasAnyRole is respected', async () => {
  setManagerStaffTestAuth(async () => user('FLOOR_STAFF', ['DELI_CHEF']));
  const actor = await requireRecipeEditor();
  assert.equal(actor.role, 'FLOOR_STAFF');
  assert.deepEqual(actor.extraRoles, ['DELI_CHEF']);
  assert.equal(
    canEditProductionBom('FLOOR_STAFF', { role: 'FLOOR_STAFF', extraRoles: ['DELI_CHEF'] }),
    true
  );
  assert.equal(
    canEditProductionBom('PRODUCTION_STAFF', {
      role: 'PRODUCTION_STAFF',
      extraRoles: ['STORE_MANAGER'],
    }),
    true
  );
  assert.equal(
    canEditProductionBom('FLOOR_STAFF', {
      role: 'FLOOR_STAFF',
      extraRoles: ['INVENTORY_MANAGER'],
    }),
    false
  );
});
