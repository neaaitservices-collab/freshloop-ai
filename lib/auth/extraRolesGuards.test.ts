import assert from 'node:assert/strict';
import test from 'node:test';
import { decidePageAccess } from '@/lib/auth/pageAccess';
import { staffUserFromRow, type StaffAuthRow } from '@/lib/auth/staffSnapshot';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { ROLES, type RoleName } from '@/lib/utils/roles';

function user(role: StaffAuthRow['role'], extraRoles: RoleName[] = []) {
  return staffUserFromRow({
    id: 'user-1',
    name: 'Alex Rivera',
    email: 'alex@freshloop.local',
    role,
    position: 'Staff',
    hourlyRate: 20,
    passwordHash: 'hash',
    credentialVersion: 0,
    deactivatedAt: null,
    extraRoles,
  });
}

test('page access unions extra roles and keeps the primary home redirect', () => {
  const floorChef = user('FLOOR_STAFF', ['DELI_CHEF']);
  assert.ok(floorChef);
  assert.deepEqual(decidePageAccess('/inventory/floor', floorChef), { action: 'allow' });
  assert.deepEqual(decidePageAccess('/production', floorChef), { action: 'allow' });
  assert.deepEqual(decidePageAccess('/admin', floorChef), {
    action: 'redirect',
    location: '/inventory/floor',
  });

  const extraIm = user('FLOOR_STAFF', ['INVENTORY_MANAGER']);
  assert.ok(extraIm);
  assert.deepEqual(decidePageAccess('/inventory', extraIm), { action: 'allow' });
  assert.deepEqual(decidePageAccess('/admin', extraIm), {
    action: 'redirect',
    location: '/inventory/floor',
  });

  const extraSm = user('INVENTORY_MANAGER', ['STORE_MANAGER']);
  assert.ok(extraSm);
  assert.deepEqual(decidePageAccess('/admin', extraSm), { action: 'allow' });
});

test('navItemsForRole(role) is unchanged for each primary role', () => {
  const expected: Record<RoleName, string[]> = {
    ADMIN: navItemsForRole('ADMIN').flatMap((item) => (item.href ? [item.href] : [])),
    STORE_MANAGER: navItemsForRole('STORE_MANAGER').flatMap((item) => (item.href ? [item.href] : [])),
    INVENTORY_MANAGER: ['/receive', '/admin/suppliers', '/inventory', '/production', '/orders', '/profile'],
    RECEIVING_CLERK: ['/receive', '/admin/suppliers', '/inventory', '/profile'],
    FLOOR_STAFF: ['/inventory/floor', '/profile'],
    DELI_CHEF: ['/production', '/profile'],
    PRODUCTION_STAFF: ['/production', '/profile'],
  };
  for (const role of ROLES) {
    assert.deepEqual(
      navItemsForRole(role).flatMap((item) => (item.href ? [item.href] : [])),
      expected[role],
      role
    );
    assert.deepEqual(navItemsForRole(role, []), navItemsForRole(role), role);
  }
});

test('nav union includes extra-role destinations', () => {
  const hrefs = navItemsForRole('FLOOR_STAFF', ['DELI_CHEF']).flatMap((item) =>
    item.href ? [item.href] : []
  );
  assert.equal(hrefs.includes('/inventory/floor'), true);
  assert.equal(hrefs.includes('/production'), true);

  const extraIm = navItemsForRole('DELI_CHEF', ['INVENTORY_MANAGER']).flatMap((item) =>
    item.href ? [item.href] : []
  );
  assert.equal(extraIm.includes('/inventory'), true);
  assert.equal(extraIm.includes('/admin'), false);

  const extraSm = navItemsForRole('FLOOR_STAFF', ['STORE_MANAGER']);
  assert.equal(extraSm.some((item) => item.href === '/admin'), true);
});
