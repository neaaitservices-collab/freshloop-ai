import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminInvoiceDetail } from '@/components/features/admin/AdminInvoiceDetail';
import { AdminInvoiceList } from '@/components/features/admin/AdminInvoiceList';
import { phoneBarItems } from '@/lib/navigation/phoneNav';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { canVisit, type RoleName } from '@/lib/utils/roles';
import { canVisitWithEffectiveRoles } from '@/lib/auth/effectiveRoles';
import {
  canCancelUnpostedProductionBatch,
  canEditProductionBom,
  canExecuteProductionBatch,
  canPostProductionBatch,
  canVoidPostedProductionBatch,
} from '@/lib/auth/staffCapabilities';
import { canEditSharedCatalogSubject } from '@/lib/auth/sharedCatalogAccess';
import { RECIPE_READER_ROLES, MANUFACTURING_ROLES } from '@/lib/auth/permissions';
import { resolveInvoiceHistoryScope } from '@/lib/domains/receiving/invoiceHistoryAccess';
import { listAdminInvoices } from '@/lib/domains/receiving/adminInvoiceRead';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import { AuthError } from '@/lib/auth/session';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { buildExpiredLotWarnings } from '@/lib/domains/inventory/expiredLotWarning';

const imSubject = { role: 'INVENTORY_MANAGER' as const, extraRoles: [] as const };

function invoiceUser(role: AuthSessionUser['role']): AuthSessionUser {
  return {
    id: `inv-${role}`,
    name: 'Tester',
    email: `${role}@test.local`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('1 — pure INVENTORY_MANAGER blocked from production, recipes, and batch actions', () => {
  for (const path of ['/production', '/kitchen', '/recipes']) {
    assert.equal(canVisit('INVENTORY_MANAGER', path), false, path);
  }
  const hrefs = navItemsForRole('INVENTORY_MANAGER').flatMap((item) =>
    item.href ? [item.href] : []
  );
  assert.equal(hrefs.includes('/production'), false);
  assert.equal(canEditProductionBom('INVENTORY_MANAGER', imSubject), false);
  assert.equal(canPostProductionBatch('INVENTORY_MANAGER', imSubject), false);
  assert.equal(canCancelUnpostedProductionBatch('INVENTORY_MANAGER', imSubject), false);
  assert.equal(canVoidPostedProductionBatch('INVENTORY_MANAGER', imSubject), false);
  assert.equal(RECIPE_READER_ROLES.includes('INVENTORY_MANAGER'), false);
  for (const file of [
    'app/api/production/bootstrap/route.ts',
    'app/api/manufacturing/route.ts',
    'app/api/manufacturing/batch/route.ts',
  ]) {
    const source = readFileSync(file, 'utf8');
    const getAt = source.indexOf('export async function GET');
    const postAt = source.indexOf('export async function POST');
    const getBlock = source.slice(getAt, postAt === -1 ? source.length : postAt);
    assert.doesNotMatch(getBlock, /INVENTORY_MANAGER/);
    assert.match(getBlock, /MANUFACTURING_ROLES/);
  }
  const recipesRoute = readFileSync('app/api/recipes/route.ts', 'utf8');
  assert.match(recipesRoute, /requireRecipeEditor/);
  assert.equal(MANUFACTURING_ROLES.includes('INVENTORY_MANAGER'), false);
});

test('1 — INVENTORY_MANAGER + STORE_MANAGER keeps production; other roles unchanged', () => {
  assert.equal(
    canVisitWithEffectiveRoles(
      { role: 'INVENTORY_MANAGER', extraRoles: ['STORE_MANAGER'] },
      '/production'
    ),
    true
  );
  assert.equal(canVisit('STORE_MANAGER', '/production'), true);
  assert.equal(canVisit('DELI_CHEF', '/production'), true);
  assert.equal(canExecuteProductionBatch('DELI_CHEF'), true);
  assert.equal(canPostProductionBatch('DELI_CHEF'), true);
  assert.equal(canEditSharedCatalogSubject(imSubject), true);
});

test('2 — invoice history scope and 403 for non-viewer roles', async () => {
  assert.deepEqual(
    resolveInvoiceHistoryScope({
      actor: { role: 'INVENTORY_MANAGER', extraRoles: [] },
      staffStoreId: null,
    }),
    { mode: 'all_stores' }
  );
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
      staffStoreId: 'store-b',
    }),
    { mode: 'assigned_store', storeId: 'store-b' }
  );

  for (const role of ['FLOOR_STAFF', 'RECEIVING_CLERK', 'DELI_CHEF', 'PRODUCTION_STAFF'] as const) {
    setManagerStaffTestAuth(async () => invoiceUser(role));
    await assert.rejects(
      () => listAdminInvoices({ invoiceNumber: 'x' }, { findDocuments: async () => [], findDocument: async () => null, findDeliveries: async () => [] }),
      (error: unknown) => error instanceof AuthError && error.status === 403
    );
  }
  setManagerStaffTestAuth(null);
});

test('2 — AdminInvoiceList and AdminInvoiceDetail render storeName first', () => {
  const listHtml = renderToStaticMarkup(
    createElement(AdminInvoiceList, {
      invoices: [
        {
          id: 'c'.repeat(24),
          invoiceNumber: 'INV-1',
          invoiceKey: 'inv-1',
          invoiceDate: 'Jan 1, 2026',
          invoiceDateKey: '2026-01-01',
          supplierId: 's'.repeat(24),
          supplierName: 'Fresh Farms',
          storeName: 'Store#2',
          createdAt: '2026-01-01T00:00:00.000Z',
          lineCount: 3,
        },
      ],
      suppliers: [],
      filters: {},
      nextCursor: null,
      notice: null,
      error: null,
      normalized: { invoiceKey: null, invoiceKeyCompact: null },
    })
  );
  assert.match(listHtml, /Store#2/);
  assert.match(listHtml, /Store#2[\s\S]*Fresh Farms/);

  const detailHtml = renderToStaticMarkup(
    createElement(AdminInvoiceDetail, {
      invoice: {
        id: 'c'.repeat(24),
        invoiceNumber: 'INV-1',
        invoiceKey: 'inv-1',
        invoiceDate: 'Jan 1, 2026',
        invoiceDateKey: '2026-01-01',
        supplierId: 's'.repeat(24),
        supplierName: 'Fresh Farms',
        storeName: 'Store#2',
        createdAt: '2026-01-01T00:00:00.000Z',
        lines: [],
      },
      filters: {},
      error: null,
    })
  );
  assert.match(detailHtml, /Store#2/);
  assert.match(detailHtml, /Fresh Farms/);
});

test('3 — unified inventory dropdown wiring', () => {
  const inventoryPage = readFileSync('app/inventory/page.tsx', 'utf8');
  assert.match(inventoryPage, /InventoryStoreScopeToggle/);
  assert.doesNotMatch(inventoryPage, /<OperationalStoreSwitcher[\s\S]*<InventoryStoreScopeToggle/);

  const toggle = readFileSync('components/features/inventory/InventoryStoreScopeToggle.tsx', 'utf8');
  assert.match(toggle, /allowAllStores=\{allowAllStores\}/);
  assert.doesNotMatch(toggle, /My store/);

  const receive = readFileSync('app/receive/page.tsx', 'utf8');
  const orders = readFileSync('app/orders/page.tsx', 'utf8');
  assert.doesNotMatch(receive, /allowAllStores/);
  assert.doesNotMatch(orders, /allowAllStores/);
});

test('4 — OperationalStoreSwitcher mobile padding and label', () => {
  const bar = readFileSync('components/features/stores/OperationalStoreSwitcher.tsx', 'utf8');
  assert.match(bar, /px-3 pt-3 sm:px-6/);
  assert.match(bar, /shrink-0/);
  assert.match(bar, /min-w-0 max-w-full/);
  assert.match(bar, /min-w-0 max-w-full flex-1/);
  assert.match(bar, /sm:min-w-\[10rem\]/);
});

test('5 — phone bar omits profile tab; desktop nav keeps profile', () => {
  const phoneNoProfile: RoleName[] = [
    'INVENTORY_MANAGER',
    'RECEIVING_CLERK',
    'FLOOR_STAFF',
    'DELI_CHEF',
    'PRODUCTION_STAFF',
  ];
  for (const role of phoneNoProfile) {
    const bar = phoneBarItems(navItemsForRole(role));
    assert.equal(bar.some((item) => item.href === '/profile'), false, role);
  }
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    const bar = phoneBarItems(navItemsForRole(role));
    assert.ok(bar.some((item) => item.href === '/admin' && item.label === 'Admin'), role);
    assert.equal(bar.some((item) => item.href === '/profile'), false, role);
  }
  const imBar = phoneBarItems(navItemsForRole('INVENTORY_MANAGER'));
  assert.ok(imBar.some((item) => item.id === 'suppliers'));
  const rcvBar = phoneBarItems(navItemsForRole('RECEIVING_CLERK'));
  assert.ok(rcvBar.some((item) => item.id === 'suppliers'));

  for (const role of ['INVENTORY_MANAGER', 'FLOOR_STAFF', 'DELI_CHEF'] as const) {
    const desktop = navItemsForRole(role).flatMap((item) => (item.href ? [item.href] : []));
    assert.ok(desktop.includes('/profile'), `desktop ${role}`);
  }
  const nav = readFileSync('components/layout/Navigation.tsx', 'utf8');
  assert.match(nav, /navItemsForRole/);
  assert.match(nav, /aria-label="Open profile"/);
});

test('6 — StaffEmployeeModal admin store label', () => {
  const modal = readFileSync('components/features/admin/StaffEmployeeModal.tsx', 'utf8');
  assert.equal(modal.includes('No store (owner)'), false);
  assert.match(modal, /<option value="">All stores<\/option>/);
});

test('receive page links saved invoices when permitted', () => {
  const page = readFileSync('app/receive/page.tsx', 'utf8');
  assert.match(page, /canVisitWithEffectiveRoles\(actor, '\/admin\/invoices'\)/);
  assert.match(page, /Saved invoices/);
});

test('7 — POS and forecasting still exclude expired stock from usable inventory', () => {
  const recordSale = readFileSync('lib/domains/inventory/recordSale.ts', 'utf8');
  assert.match(recordSale, /excludeExpired:\s*true/);
  const orderSuggestion = readFileSync('lib/domains/inventory/orderSuggestion.ts', 'utf8');
  assert.match(orderSuggestion, /expiredFloorQty/);
  const stockRescue = readFileSync('lib/domains/inventory/stock.ts', 'utf8');
  const rescueBlock = stockRescue.slice(
    stockRescue.indexOf("action === 'rescue'"),
    stockRescue.indexOf('/** Discard quantity from `Kitchen_Prep`')
  );
  assert.match(rescueBlock, /excludeExpired:\s*false/);
  const executeBatch = readFileSync('lib/domains/manufacturing/executeBatch.ts', 'utf8');
  assert.match(executeBatch, /excludeExpired:\s*false/);
  assert.match(executeBatch, /buildExpiredLotWarnings/);
  const mfgRoute = readFileSync('app/api/manufacturing/route.ts', 'utf8');
  assert.match(mfgRoute, /expiredLotWarnings/);
  const prepOpts = readFileSync('lib/domains/manufacturing/prepIngredientOptions.ts', 'utf8');
  assert.match(prepOpts, /expiredLots/);
});

test('7 — buildExpiredLotWarnings flags expired allocations', () => {
  const expired = new Date('2019-01-01T00:00:00.000Z');
  const fresh = new Date('2099-01-01T00:00:00.000Z');
  const warnings = buildExpiredLotWarnings(
    [
      {
        lotId: 'lot-exp',
        qty: 2,
        unitCost: 1,
        expirationDate: expired,
        receivedAt: expired,
      },
      {
        lotId: 'lot-fresh',
        qty: 3,
        unitCost: 1,
        expirationDate: fresh,
        receivedAt: fresh,
      },
    ],
    new Date('2026-01-01T00:00:00.000Z')
  );
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]!.lotId, 'lot-exp');
  assert.equal(warnings[0]!.qty, 2);
});

test('8 — Short-Dated Action Queue inline actions without nested buttons', () => {
  const list = readFileSync('components/features/inventory/SubInventoryTransferList.tsx', 'utf8');
  assert.match(list, /ShortDatedQueueActions/);
  assert.match(list, /queueModalActions \? \(/);
  const queueStart = list.indexOf('queueModalActions ? (');
  const actionsAt = list.indexOf('<ShortDatedQueueActions', queueStart);
  assert.ok(queueStart >= 0 && actionsAt > queueStart);
  const queueBranch = list.slice(queueStart, actionsAt);
  assert.match(queueBranch, /<button/);
  assert.match(queueBranch, /<\/button>/);
  assert.doesNotMatch(queueBranch, /ShortDatedQueueActions/);

  const actions = readFileSync('components/features/inventory/ShortDatedQueueActions.tsx', 'utf8');
  assert.match(actions, /Send to production/);
  assert.match(actions, /Record waste/);
  assert.match(actions, /'rescue'/);
  assert.match(actions, /'waste'/);
  assert.match(actions, /performMove/);
  assert.match(actions, /executeInventoryMove/);
  assert.doesNotMatch(actions, /markdown/i);
});