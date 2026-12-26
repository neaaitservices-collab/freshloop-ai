import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canHoldAllStores,
  canVisitWithEffectiveRoles,
  getEffectiveRoles,
  sanitizeExtraRoles,
} from '@/lib/auth/effectiveRoles';
import { canVisit, ROLES, type RoleName } from '@/lib/utils/roles';

test('effective roles union and dedupe with primary first', () => {
  assert.deepEqual(
    getEffectiveRoles({ role: 'FLOOR_STAFF', extraRoles: ['DELI_CHEF', 'FLOOR_STAFF', 'DELI_CHEF'] }),
    ['FLOOR_STAFF', 'DELI_CHEF']
  );
});

test('ADMIN inside extraRoles is ignored', () => {
  assert.deepEqual(getEffectiveRoles({ role: 'FLOOR_STAFF', extraRoles: ['ADMIN', 'DELI_CHEF'] }), [
    'FLOOR_STAFF',
    'DELI_CHEF',
  ]);
});

test('sanitizeExtraRoles drops ADMIN, unknown values, and the primary role', () => {
  assert.deepEqual(
    sanitizeExtraRoles('RECEIVING_CLERK', ['ADMIN', 'NOPE', 'RECEIVING_CLERK', 'DELI_CHEF', 'DELI_CHEF']),
    ['DELI_CHEF']
  );
  assert.deepEqual(sanitizeExtraRoles('FLOOR_STAFF', 'DELI_CHEF'), []);
});

test('canHoldAllStores is true for extra INVENTORY_MANAGER', () => {
  assert.equal(
    canHoldAllStores({ role: 'FLOOR_STAFF', extraRoles: ['INVENTORY_MANAGER'] }),
    true
  );
  assert.equal(canHoldAllStores({ role: 'FLOOR_STAFF', extraRoles: [] }), false);
});

test('canVisitWithEffectiveRoles unions page access', () => {
  const floorChef = { role: 'FLOOR_STAFF' as const, extraRoles: ['DELI_CHEF'] as RoleName[] };
  assert.equal(canVisitWithEffectiveRoles(floorChef, '/inventory/floor'), true);
  assert.equal(canVisitWithEffectiveRoles(floorChef, '/production'), true);

  const chefIm = { role: 'DELI_CHEF' as const, extraRoles: ['INVENTORY_MANAGER'] as RoleName[] };
  assert.equal(canVisitWithEffectiveRoles(chefIm, '/inventory'), true);

  const extraIm = { role: 'FLOOR_STAFF' as const, extraRoles: ['INVENTORY_MANAGER'] as RoleName[] };
  assert.equal(canVisitWithEffectiveRoles(extraIm, '/admin'), false);

  const extraSm = { role: 'FLOOR_STAFF' as const, extraRoles: ['STORE_MANAGER'] as RoleName[] };
  assert.equal(canVisitWithEffectiveRoles(extraSm, '/admin'), true);
});

test('empty extraRoles matches canVisit for the primary role', () => {
  for (const role of ROLES) {
    for (const path of ['/admin', '/inventory', '/inventory/floor', '/production', '/orders', '/receive']) {
      assert.equal(
        canVisitWithEffectiveRoles({ role, extraRoles: [] }, path),
        canVisit(role, path),
        `${role} ${path}`
      );
    }
  }
});
