import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const DELETED_MULTI_STORE_UI_FILES = [
  'components/features/admin/AdminStoreSwitcher.tsx',
  'components/features/admin/AdminStoreSwitchProvider.tsx',
  'components/features/admin/AdminStoresPanel.tsx',
  'components/features/admin/AllStoresStatsPanel.tsx',
  'components/features/admin/AllStoresInvoicesPanel.tsx',
  'components/features/admin/AllStoresInventoryPanel.tsx',
  'components/features/admin/AllStoresViewSwitch.tsx',
  'components/features/stores/OperationalStoreSwitcher.tsx',
  'components/features/inventory/InventoryStoreScopeToggle.tsx',
  'lib/domains/ui/adminStatsStoreCards.ts',
] as const;

test('deleted multi-store UI files are absent from disk', () => {
  for (const file of DELETED_MULTI_STORE_UI_FILES) {
    assert.equal(existsSync(file), false, file);
  }
});

test('admin layout renders shell, section header, and children without store switcher', () => {
  const layout = readFileSync('app/admin/layout.tsx', 'utf8');
  assert.match(layout, /ProtectedShell/);
  assert.match(layout, /AdminSectionHeader/);
  assert.match(layout, /\{children\}/);
  assert.doesNotMatch(layout, /AdminStoreSwitcher/);
  assert.doesNotMatch(layout, /AdminStoreSwitchProvider/);
});

test('admin settings page does not render the Stores panel', () => {
  const settings = readFileSync('app/admin/settings/page.tsx', 'utf8');
  assert.doesNotMatch(settings, /AdminStoresPanel/);
  assert.doesNotMatch(settings, /isMultiStoreFeatureEnabled/);
});

test('AdminStats stays on the single-store stats view', () => {
  const stats = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.doesNotMatch(stats, /AllStoresStatsPanel/);
  assert.doesNotMatch(stats, /AllStoresInvoicesPanel/);
  assert.doesNotMatch(stats, /AllStoresInventoryPanel/);
  assert.doesNotMatch(stats, /AllStoresViewSwitch/);
  assert.doesNotMatch(stats, /\/api\/admin\/stores\/active/);
});

test('operational pages omit store switchers and keep server data loaders', () => {
  const inventory = readFileSync('app/inventory/page.tsx', 'utf8');
  const receive = readFileSync('app/receive/page.tsx', 'utf8');
  const orders = readFileSync('app/orders/page.tsx', 'utf8');

  for (const [file, source] of [
    ['app/inventory/page.tsx', inventory],
    ['app/receive/page.tsx', receive],
    ['app/orders/page.tsx', orders],
  ] as const) {
    assert.doesNotMatch(source, /OperationalStoreSwitcher/, file);
    assert.doesNotMatch(source, /InventoryStoreScopeToggle/, file);
    assert.doesNotMatch(source, /loadOperationalStoreSwitcherForUser/, file);
  }

  assert.match(inventory, /getStockLevelsRsc/);
  assert.match(receive, /loadReceivePageBootstrapRsc/);
  assert.match(orders, /getOperationalStoreForRequest/);
});

test('staff UI has no store dropdown, badge, stores fetch, or storeId payload write', () => {
  const modal = readFileSync('components/features/admin/StaffEmployeeModal.tsx', 'utf8');
  const roster = readFileSync('components/features/admin/StaffRosterCards.tsx', 'utf8');
  const table = readFileSync('components/features/admin/UserManagementTable.tsx', 'utf8');

  assert.doesNotMatch(modal, /aria-label="Store"/);
  assert.doesNotMatch(modal, /storeSelectAdmin/);
  assert.doesNotMatch(modal, /multiStore/);
  assert.doesNotMatch(roster, /user\.storeName/);
  assert.doesNotMatch(roster, /All stores/);
  assert.doesNotMatch(table, /\/api\/admin\/stores/);
  assert.doesNotMatch(table, /payload\.storeId/);
});

test('back-end multi-store files remain intact', () => {
  assert.equal(existsSync('app/api/admin/stores/route.ts'), true);
  assert.equal(existsSync('lib/domains/stores/activeStore.ts'), true);
  assert.equal(existsSync('lib/config/featureFlags.ts'), true);
});

test('all-stores inventory route is admin-only and not operational-scoped', () => {
  const route = readFileSync('app/api/admin/inventory/all-stores/route.ts', 'utf8');
  assert.match(route, /requireAdminStaff/);
  assert.match(route, /NO_STORE_HEADERS/);
  assert.doesNotMatch(route, /getOperationalStoreForRequest/);
});

test('all-stores invoices route is admin-only and not operational-scoped', () => {
  const route = readFileSync('app/api/admin/invoices/all-stores/route.ts', 'utf8');
  assert.match(route, /requireAdminStaff/);
  assert.match(route, /NO_STORE_HEADERS/);
  assert.doesNotMatch(route, /getOperationalStoreForRequest/);
});

test('AdminViewTabs spans full width on mobile', () => {
  const tabs = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  assert.match(tabs, /max-sm:w-full max-sm:justify-between/);
  assert.match(tabs, /max-sm:mr-0/);
});
