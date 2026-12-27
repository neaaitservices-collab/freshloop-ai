import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { decideFreshNavigation } from '@/lib/auth/pageAccess';
import { staffUserFromRow, type StaffAuthRow } from '@/lib/auth/staffSnapshot';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { phoneBarItems } from '@/lib/navigation/phoneNav';
import { ROLES, canVisit, homeForRole, type RoleName } from '@/lib/utils/roles';

function user(role: StaffAuthRow['role']) {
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
  });
}

const MANAGERS: Record<RoleName, boolean> = {
  ADMIN: true,
  STORE_MANAGER: true,
  INVENTORY_MANAGER: false,
  RECEIVING_CLERK: false,
  FLOOR_STAFF: false,
  DELI_CHEF: false,
  PRODUCTION_STAFF: false,
};

const ALL_ROLES: Record<RoleName, boolean> = {
  ADMIN: true,
  STORE_MANAGER: true,
  INVENTORY_MANAGER: true,
  RECEIVING_CLERK: true,
  FLOOR_STAFF: true,
  DELI_CHEF: true,
  PRODUCTION_STAFF: true,
};

/**
 * Page permissions after this change.
 * /profile is the only route opened to every signed-in role.
 * Other cells stay on the previous canVisit result.
 */
const ROUTE_MATRIX: Record<string, Record<RoleName, boolean>> = {
  '/profile': ALL_ROLES,
  '/admin': MANAGERS,
  '/admin/suppliers': {
    ...MANAGERS,
    INVENTORY_MANAGER: true,
    RECEIVING_CLERK: true,
  },
  '/admin/invoices': {
    ...MANAGERS,
    INVENTORY_MANAGER: true,
  },
  '/admin/users': MANAGERS,
  '/admin/settings': MANAGERS,
  '/admin/departments': MANAGERS,
  '/admin/sales-import': MANAGERS,
  '/admin/executive': MANAGERS,
  '/orders': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: true,
    RECEIVING_CLERK: false,
    FLOOR_STAFF: false,
    DELI_CHEF: false,
    PRODUCTION_STAFF: false,
  },
  '/operations': MANAGERS,
  '/receive': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: true,
    RECEIVING_CLERK: true,
    FLOOR_STAFF: false,
    DELI_CHEF: false,
    PRODUCTION_STAFF: false,
  },
  '/inventory': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: true,
    RECEIVING_CLERK: true,
    FLOOR_STAFF: false,
    DELI_CHEF: false,
    PRODUCTION_STAFF: false,
  },
  '/inventory/counts': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: true,
    RECEIVING_CLERK: true,
    FLOOR_STAFF: true,
    DELI_CHEF: false,
    PRODUCTION_STAFF: false,
  },
  '/inventory/floor': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: true,
    RECEIVING_CLERK: true,
    FLOOR_STAFF: true,
    DELI_CHEF: false,
    PRODUCTION_STAFF: false,
  },
  '/production': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: false,
    RECEIVING_CLERK: false,
    FLOOR_STAFF: false,
    DELI_CHEF: true,
    PRODUCTION_STAFF: true,
  },
  '/kitchen': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: false,
    RECEIVING_CLERK: false,
    FLOOR_STAFF: false,
    DELI_CHEF: true,
    PRODUCTION_STAFF: true,
  },
  '/recipes': {
    ADMIN: true,
    STORE_MANAGER: true,
    INVENTORY_MANAGER: false,
    RECEIVING_CLERK: false,
    FLOOR_STAFF: false,
    DELI_CHEF: false,
    PRODUCTION_STAFF: false,
  },
};

test('role-by-route matrix allows /profile for every signed-in role', () => {
  for (const role of ROLES) {
    assert.equal(ROUTE_MATRIX['/profile'][role], true, role);
  }
  for (const [path, expected] of Object.entries(ROUTE_MATRIX)) {
    for (const role of ROLES) {
      assert.equal(canVisit(role, path), expected[role], `${role} ${path}`);
      const session = user(role);
      assert.ok(session);
      const decision = decideFreshNavigation(path, session);
      if (expected[role]) {
        assert.deepEqual(decision, { action: 'allow' }, `${role} ${path}`);
      } else {
        assert.equal(decision.action, 'redirect', `${role} ${path}`);
      }
    }
  }
});

test('/admin/settings rejects non-managers', () => {
  assert.deepEqual(decideFreshNavigation('/admin/settings', null), {
    action: 'redirect',
    location: '/login?callbackUrl=%2Fadmin%2Fsettings',
  });
  for (const role of ['INVENTORY_MANAGER', 'RECEIVING_CLERK', 'FLOOR_STAFF', 'DELI_CHEF'] as const) {
    const session = user(role);
    assert.ok(session);
    assert.equal(canVisit(role, '/admin/settings'), false, role);
    assert.deepEqual(decideFreshNavigation('/admin/settings', session), {
      action: 'redirect',
      location: homeForRole(role),
    });
  }
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    const session = user(role);
    assert.ok(session);
    assert.deepEqual(decideFreshNavigation('/admin/settings', session), { action: 'allow' }, role);
  }
});

test('profile stays off for signed-out visitors and does not open other profile paths', () => {
  assert.deepEqual(decideFreshNavigation('/profile', null), {
    action: 'redirect',
    location: '/login?callbackUrl=%2Fprofile',
  });
  assert.equal(canVisit('FLOOR_STAFF', '/profile?tab=details'), true);
  assert.equal(canVisit('FLOOR_STAFF', '/profile/extra'), false);
  assert.equal(canVisit('FLOOR_STAFF', '/admin'), false);
  assert.equal(canVisit('RECEIVING_CLERK', '/admin/suppliers'), true);
});

test('every nav link a role is shown passes canVisit for that role', () => {
  for (const role of ROLES) {
    const items = navItemsForRole(role);
    const hrefs = items.flatMap((item) => (item.href ? [item.href] : []));
    assert.ok(hrefs.includes('/profile') || role === 'ADMIN' || role === 'STORE_MANAGER');
    for (const item of items) {
      if (!item.href) continue;
      assert.equal(canVisit(role, item.href), true, `${role} ${item.id} ${item.href}`);
    }
  }

  const floor = navItemsForRole('FLOOR_STAFF');
  assert.deepEqual(
    floor.flatMap((item) => (item.href ? [item.href] : [])),
    ['/inventory/floor', '/profile']
  );
  assert.equal(floor.find((item) => item.id === 'account')?.label, 'Profile');
  const receiving = navItemsForRole('RECEIVING_CLERK');
  assert.deepEqual(
    receiving.flatMap((item) => (item.href ? [item.href] : [])),
    ['/receive', '/admin/suppliers', '/inventory', '/profile']
  );

  const inventoryManager = navItemsForRole('INVENTORY_MANAGER');
  const imHrefs = inventoryManager.flatMap((item) => (item.href ? [item.href] : []));
  assert.ok(imHrefs.includes('/receive'));
  assert.ok(imHrefs.includes('/inventory'));
  assert.ok(imHrefs.includes('/orders'));
  assert.ok(imHrefs.includes('/admin/suppliers'));
  assert.ok(imHrefs.includes('/profile'));
  assert.equal(imHrefs.includes('/production'), false);

  const imPhone = phoneBarItems(inventoryManager);
  assert.deepEqual(
    imPhone.map((item) => item.label),
    ['Receive', 'Suppliers', 'Inventory', 'Orders']
  );

  const deli = navItemsForRole('DELI_CHEF');
  assert.deepEqual(
    deli.flatMap((item) => (item.href ? [item.href] : [])),
    ['/production', '/profile']
  );
  assert.deepEqual(
    deli.map((item) => item.label).sort(),
    ['Production', 'Profile'].sort()
  );
  assert.deepEqual(
    phoneBarItems(deli)
      .map((item) => item.label)
      .sort(),
    ['Production'].sort()
  );

  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    const hrefs = navItemsForRole(role).flatMap((item) => (item.href ? [item.href] : []));
    assert.equal(hrefs[0], '/admin');
    assert.ok(hrefs.includes('/admin/suppliers'));
    assert.equal(hrefs.includes('/profile'), false);
  }
});

test('DELI_CHEF cannot open inventory pages and is sent to production', () => {
  const deli = user('DELI_CHEF');
  assert.ok(deli);
  for (const path of [
    '/inventory',
    '/inventory/floor',
    '/inventory/counts',
    '/inventory/counts/session-1',
  ]) {
    assert.equal(canVisit('DELI_CHEF', path), false, path);
    assert.deepEqual(decideFreshNavigation(path, deli), {
      action: 'redirect',
      location: '/production',
    });
  }
  assert.deepEqual(decideFreshNavigation('/production', deli), { action: 'allow' });
  assert.deepEqual(decideFreshNavigation('/profile', deli), { action: 'allow' });
  for (const role of ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER', 'RECEIVING_CLERK'] as const) {
    const session = user(role);
    assert.ok(session);
    assert.deepEqual(decideFreshNavigation('/inventory', session), { action: 'allow' }, role);
  }
  const floorStaff = user('FLOOR_STAFF');
  assert.ok(floorStaff);
  assert.deepEqual(decideFreshNavigation('/inventory/floor', floorStaff), { action: 'allow' });
});

test('floor staff profile navigation is allowed and /admin still sends them home', () => {
  const floor = user('FLOOR_STAFF');
  assert.ok(floor);
  assert.deepEqual(decideFreshNavigation('/profile', floor), { action: 'allow' });
  assert.deepEqual(decideFreshNavigation('/admin', floor), {
    action: 'redirect',
    location: '/inventory/floor',
  });
  assert.deepEqual(decideFreshNavigation('/admin/suppliers', floor), {
    action: 'redirect',
    location: '/inventory/floor',
  });
});

test('profile page guards /profile and renders only the personal profile', () => {
  const page = readFileSync('app/profile/page.tsx', 'utf8');
  const guardAt = page.indexOf("guardFreshPage('/profile')");
  const viewAt = page.indexOf('<PersonalProfile');
  assert.ok(guardAt !== -1 && viewAt !== -1 && guardAt < viewAt);
  assert.equal(page.includes('UserManagementTable'), false);
  assert.equal(page.includes('getAdminStoreStatsBundle'), false);
  assert.equal(page.includes('getStockLevels'), false);

  const form = readFileSync('components/features/profile/PersonalProfile.tsx', 'utf8');
  assert.match(form, /fetch\(`\/api\/users\/\$\{activeUser\.id\}`/);
  assert.equal(form.includes('UserManagementTable'), false);
  assert.equal(form.includes('/api/admin/settings'), false);

  const patch = readFileSync('app/api/users/[id]/route.ts', 'utf8');
  assert.match(patch, /if \(!isSelf && !isManager\(actor\.role\)\)/);
  assert.match(patch, /Only a manager can change a position/);
  assert.match(patch, /Only a manager can change hourly wage/);
});
