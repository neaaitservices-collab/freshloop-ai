import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { phoneBarItems } from '@/lib/navigation/phoneNav';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { canVisit } from '@/lib/utils/roles';
import { operationalStoreSwitcherFlags } from '@/lib/domains/stores/operationalStoreSwitch';
import {
  canEditProductionBom,
} from '@/lib/auth/staffCapabilities';
import { canVisitWithEffectiveRoles } from '@/lib/auth/effectiveRoles';

test('INVENTORY_MANAGER inventory navigation wiring without production', () => {
  for (const path of ['/production', '/recipes', '/kitchen']) {
    assert.equal(canVisit('INVENTORY_MANAGER', path), false, path);
    assert.equal(canVisit('RECEIVING_CLERK', path), false, path);
    assert.equal(canVisit('FLOOR_STAFF', path), false, path);
  }
  assert.equal(canVisit('INVENTORY_MANAGER', '/admin/invoices'), true);
  const hrefs = navItemsForRole('INVENTORY_MANAGER').flatMap((item) =>
    item.href ? [item.href] : []
  );
  assert.equal(hrefs.includes('/production'), false);
});

test('production routes use manufacturing roles only (source)', () => {
  for (const file of [
    'app/api/production/bootstrap/route.ts',
    'app/api/manufacturing/route.ts',
    'app/api/manufacturing/batch/route.ts',
  ]) {
    const source = readFileSync(file, 'utf8');
    const getAt = source.indexOf('export async function GET');
    const postAt = source.indexOf('export async function POST');
    const getBlock = source.slice(getAt, postAt === -1 ? source.length : postAt);
    assert.match(getBlock, /requireRoles\(MANUFACTURING_ROLES\)/);
    assert.doesNotMatch(getBlock, /INVENTORY_MANAGER/);
  }
});

test('Production dashboard recipe edit and batch review wiring', () => {
  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.match(dashboard, /canEditProductionBom\(activeUser\?\.role, roleSubject\)/);
  assert.match(dashboard, /canExecuteProductionBatch\(activeUser\?\.role, roleSubject\)/);
  assert.match(dashboard, /canReviewBatches/);
  assert.equal(canEditProductionBom('INVENTORY_MANAGER', { role: 'INVENTORY_MANAGER', extraRoles: [] }), false);
  assert.equal(
    canEditProductionBom('FLOOR_STAFF', { role: 'FLOOR_STAFF', extraRoles: ['INVENTORY_MANAGER'] }),
    false
  );
  const permissions = readFileSync('lib/auth/permissions.ts', 'utf8');
  assert.doesNotMatch(permissions, /RECIPE_READER_ROLES[\s\S]*INVENTORY_MANAGER/);
  const recipesRoute = readFileSync('app/api/recipes/route.ts', 'utf8');
  assert.match(recipesRoute, /requireRecipeReader/);
  assert.match(recipesRoute, /requireRecipeEditor/);
});

test('Admin inventory workspace override and counts use manager roles with extra roles', () => {
  const source = readFileSync('components/features/inventory/AdminInventoryWorkspace.tsx', 'utf8');
  assert.match(source, /hasAnyRole\(roleSubject, \['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'\]\)/);
  assert.match(source, /canOpenCounts/);
  assert.match(source, /canOpenCounts/);
  assert.match(source, /<CountsLinkButton visible=\{canOpenCounts \|\| canSetStorePull\}/);
});

test('POS catalog sync is Admin-only', () => {
  const source = readFileSync('app/api/admin/pos/catalog/sync/route.ts', 'utf8');
  assert.match(source, /requireAdminStaff\(\)/);
  assert.doesNotMatch(source, /requireManagerStaff/);
});

test('count line upsert passes actor extra roles into session access', () => {
  const domain = readFileSync('lib/domains/inventory/countSessions/countSessions.ts', 'utf8');
  assert.match(domain, /actorExtraRoles/);
  assert.match(domain, /extraRoles: input\.actorExtraRoles/);
  const route = readFileSync('app/api/count-sessions/[id]/lines/route.ts', 'utf8');
  assert.match(route, /actorExtraRoles: actor\.extraRoles/);
});

test('phone bar suppliers shortcut for profile-based roles', () => {
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    const bar = phoneBarItems(navItemsForRole(role));
    assert.deepEqual(bar.map((item) => item.label), [
      'Admin',
      'Receive',
      'Inventory',
      'Orders',
      'Production',
    ]);
  }
  const floor = phoneBarItems(navItemsForRole('FLOOR_STAFF'));
  assert.deepEqual(floor.map((item) => item.href), ['/inventory/floor']);
  const chef = phoneBarItems(navItemsForRole('DELI_CHEF'));
  assert.deepEqual(chef.map((item) => item.href), ['/production']);
});

test('admin view tabs and suppliers invoices respect effective page access', () => {
  const tabs = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  assert.match(tabs, /canVisitWithEffectiveRoles/);
  assert.match(tabs, /useRole\(\)/);
  const suppliersPage = readFileSync('app/admin/suppliers/page.tsx', 'utf8');
  assert.match(suppliersPage, /canVisitWithEffectiveRoles\(roleSubject, '\/admin\/invoices'\)/);
  assert.equal(
    canVisitWithEffectiveRoles({ role: 'INVENTORY_MANAGER', extraRoles: [] }, '/admin'),
    false
  );
  assert.equal(
    canVisitWithEffectiveRoles({ role: 'INVENTORY_MANAGER', extraRoles: [] }, '/admin/invoices'),
    true
  );
  assert.equal(
    canVisitWithEffectiveRoles({ role: 'RECEIVING_CLERK', extraRoles: [] }, '/admin/invoices'),
    false
  );
  assert.equal(
    canVisitWithEffectiveRoles({ role: 'STORE_MANAGER', extraRoles: [] }, '/admin/invoices'),
    true
  );
});

test('admin settings hides Labels and POS for non-admin', () => {
  const page = readFileSync('app/admin/settings/page.tsx', 'utf8');
  const labelsAt = page.indexOf('title="Labels"');
  const posWrapAt = page.indexOf('{isAdmin(user.role) ? (\n        <Suspense');
  assert.ok(labelsAt !== -1 && posWrapAt !== -1);
  const labelsBlock = page.slice(Math.max(0, labelsAt - 120), labelsAt);
  assert.match(labelsBlock, /isAdmin\(user\.role\)/);
  assert.match(page.slice(posWrapAt, posWrapAt + 80), /isAdmin\(user\.role\)/);
});

test('all-stores toggle is admin and inventory manager only when multi-store', () => {
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'STORE_MANAGER',
      staffStoreId: 'store-a',
      storeCount: 2,
    }).showAllStoresToggle,
    false
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'ADMIN',
      staffStoreId: null,
      storeCount: 2,
    }).showAllStoresToggle,
    true
  );
  assert.equal(
    operationalStoreSwitcherFlags({
      role: 'INVENTORY_MANAGER',
      staffStoreId: null,
      storeCount: 2,
    }).showAllStoresToggle,
    true
  );
});

test('setup-link applies cross-store employee scope before token creation', () => {
  const route = readFileSync('app/api/users/[id]/setup-link/route.ts', 'utf8');
  const tokenAt = route.indexOf('const resetToken = await createPasswordResetToken');
  assert.ok(tokenAt !== -1);
  const storeBlock = route.slice(0, tokenAt);
  assert.match(storeBlock, /listStores/);
  assert.match(storeBlock, /getOperationalStoreForRequest/);
  assert.match(storeBlock, /isStaffInOperationalStore/);
  assert.match(storeBlock, /Employee not found\./);
});