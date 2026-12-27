import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { phoneBarItems } from '@/lib/navigation/phoneNav';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { canVisit } from '@/lib/utils/roles';
import { canVisitWithEffectiveRoles } from '@/lib/auth/effectiveRoles';
import {
  canCancelUnpostedProductionBatch,
  canEditProductionBom,
  canPostProductionBatch,
  canVoidPostedProductionBatch,
} from '@/lib/auth/staffCapabilities';
import { resolveInvoiceHistoryScope } from '@/lib/domains/receiving/invoiceHistoryAccess';

test('inventory manager is scoped to inventory routes and saved invoice admin paths', () => {
  for (const path of ['/receive', '/inventory', '/orders', '/admin/invoices', '/admin/invoices/x']) {
    assert.equal(canVisit('INVENTORY_MANAGER', path), true, path);
  }
  for (const path of ['/production', '/kitchen', '/recipes', '/admin', '/admin/settings']) {
    assert.equal(canVisit('INVENTORY_MANAGER', path), false, path);
  }
  const hrefs = navItemsForRole('INVENTORY_MANAGER').flatMap((item) =>
    item.href ? [item.href] : []
  );
  assert.equal(hrefs.includes('/production'), false);
  assert.ok(hrefs.includes('/admin/suppliers'));
});

test('extra STORE_MANAGER keeps production when not primary inventory manager nav', () => {
  assert.equal(
    canVisitWithEffectiveRoles(
      { role: 'INVENTORY_MANAGER', extraRoles: ['STORE_MANAGER'] },
      '/production'
    ),
    true
  );
});

test('inventory manager production batch and recipe capabilities are removed', () => {
  const im = { role: 'INVENTORY_MANAGER' as const, extraRoles: [] as const };
  assert.equal(canEditProductionBom('INVENTORY_MANAGER', im), false);
  assert.equal(canPostProductionBatch('INVENTORY_MANAGER', im), false);
  assert.equal(canCancelUnpostedProductionBatch('INVENTORY_MANAGER', im), false);
  assert.equal(canVoidPostedProductionBatch('INVENTORY_MANAGER', im), false);
  assert.equal(canEditProductionBom('ADMIN', { role: 'ADMIN', extraRoles: [] }), true);
});

test('phone bar drops profile tab but keeps suppliers for inventory manager', () => {
  const bar = phoneBarItems(navItemsForRole('INVENTORY_MANAGER'));
  assert.equal(
    bar.some((item) => item.href === '/profile'),
    false
  );
  assert.ok(bar.some((item) => item.href === '/admin/suppliers'));
  assert.deepEqual(bar.map((item) => item.label), [
    'Receive',
    'Suppliers',
    'Inventory',
    'Orders',
  ]);
});

test('central inventory manager invoice history is all-stores', () => {
  assert.deepEqual(
    resolveInvoiceHistoryScope({
      actor: { role: 'INVENTORY_MANAGER', extraRoles: ['STORE_MANAGER'] },
      staffStoreId: null,
    }),
    { mode: 'all_stores' }
  );
  assert.deepEqual(
    resolveInvoiceHistoryScope({
      actor: { role: 'INVENTORY_MANAGER', extraRoles: [] },
      staffStoreId: 'store-a',
    }),
    { mode: 'assigned_store', storeId: 'store-a' }
  );
  assert.deepEqual(
    resolveInvoiceHistoryScope({
      actor: { role: 'INVENTORY_MANAGER', extraRoles: ['STORE_MANAGER'] },
      staffStoreId: 'store-a',
    }),
    { mode: 'operational_store' }
  );
});

test('operational store switcher supports all-stores inventory scope option', () => {
  const source = readFileSync('components/features/stores/OperationalStoreSwitcher.tsx', 'utf8');
  assert.match(source, /allowAllStores/);
  assert.match(source, /__all__/);
  const toggle = readFileSync('components/features/inventory/InventoryStoreScopeToggle.tsx', 'utf8');
  assert.match(toggle, /allowAllStores/);
  assert.doesNotMatch(toggle, /My store/);
});

test('staff admin store label reads All stores', () => {
  const modal = readFileSync('components/features/admin/StaffEmployeeModal.tsx', 'utf8');
  assert.match(modal, /All stores/);
  assert.equal(modal.includes('No store (owner)'), false);
});

test('receive page links saved invoices when permitted', () => {
  const page = readFileSync('app/receive/page.tsx', 'utf8');
  assert.match(page, /canVisitWithEffectiveRoles\(actor, '\/admin\/invoices'\)/);
  assert.match(page, /Saved invoices/);
});