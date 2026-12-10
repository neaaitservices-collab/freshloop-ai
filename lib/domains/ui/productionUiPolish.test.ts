import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { ledgerLocationName } from '@/lib/domains/inventory/ledgerLocationName';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import { batchActionLabel } from '@/lib/domains/manufacturing/batchActionLabel';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { phoneBarItems, PHONE_NAV_HOMES } from '@/lib/navigation/phoneNav';
import {
  isAdminViewTabActive,
  pushAdminView,
  selectedAdminViewHref,
} from '@/components/features/admin/AdminViewTabs';

test('phone nav is Admin, Receive, Inventory, and Production', () => {
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    const bar = phoneBarItems(navItemsForRole(role));
    assert.deepEqual(
      bar.map((item) => item.label),
      ['Admin', 'Receive', 'Inventory', 'Production'],
      role
    );
    assert.equal(bar.some((item) => item.label === 'Suppliers' || item.label === 'More'), false);
    assert.equal(bar.some((item) => item.href === '/orders'), false);
    assert.equal(bar.find((item) => item.id === 'inventory')?.href, '/inventory');
  }

  const receiving = phoneBarItems(navItemsForRole('RECEIVING_CLERK'));
  assert.deepEqual(
    receiving.map((item) => item.label),
    ['Profile', 'Receive', 'Stock']
  );
  assert.equal(receiving.some((item) => item.href === '/admin/suppliers'), false);

  const floor = phoneBarItems(navItemsForRole('FLOOR_STAFF'));
  assert.deepEqual(
    floor.map((item) => item.href),
    ['/profile', '/inventory/floor']
  );

  const deli = phoneBarItems(navItemsForRole('DELI_CHEF'));
  assert.deepEqual(
    deli.map((item) => item.href),
    ['/profile', '/inventory', '/production']
  );

  assert.equal(PHONE_NAV_HOMES.orders, '/admin/settings#orders');
  assert.equal(PHONE_NAV_HOMES.suppliers, '/admin/suppliers');
});

const PHONE_POLISH_FILES = [
  'app/operations/page.tsx',
  'components/features/inventory/SubInventoryTransferBar.tsx',
  'components/features/inventory/SubInventoryTransferList.tsx',
  'components/features/operations/VolumetricScrapForm.tsx',
  'components/features/production/ProductionActiveBomPanel.tsx',
  'components/features/production/ProductionBomKpiBadges.tsx',
  'components/features/production/ProductionDashboard.tsx',
  'components/features/production/ProductionDashboardHeader.tsx',
  'components/features/production/ProductionMobileSectionNav.tsx',
  'components/features/recipes/ManualRecipeCreatorModal.tsx',
  'components/features/recipes/RecipeCatalogCard.tsx',
  'components/features/recipes/RecipeProductionModal.tsx',
  'components/layout/Navigation.tsx',
];

test('phone polish screens use at least 12px text', () => {
  for (const file of PHONE_POLISH_FILES) {
    const source = readFileSync(file, 'utf8');
    assert.equal(/text-\[(?:8|9|10|11)px\]/.test(source), false, file);
  }
});

test('admin views are inline tabs for Overview, Suppliers, Departments, and Sales CSV', () => {
  assert.equal(selectedAdminViewHref('/admin'), '/admin');
  assert.equal(selectedAdminViewHref('/admin/executive'), '');
  assert.equal(selectedAdminViewHref('/admin/executive/detail'), '');
  assert.equal(selectedAdminViewHref('/admin/suppliers'), '/admin/suppliers');
  assert.equal(selectedAdminViewHref('/admin/departments'), '/admin/departments');
  assert.equal(selectedAdminViewHref('/admin/sales-import'), '/admin/sales-import');
  assert.equal(selectedAdminViewHref('/admin/settings'), '');
  assert.equal(selectedAdminViewHref('/receive'), '');
  assert.equal(isAdminViewTabActive('/admin/suppliers', '/admin'), false);
  assert.equal(isAdminViewTabActive('/admin', '/admin'), true);

  const pushed: string[] = [];
  const push = (href: string) => {
    pushed.push(href);
  };
  pushAdminView(push, '/admin');
  pushAdminView(push, '/admin/suppliers');
  pushAdminView(push, '/production');
  pushAdminView(push, '/admin/departments');
  pushAdminView(push, '/admin/sales-import');
  assert.deepEqual(pushed, [
    '/admin',
    '/admin/suppliers',
    '/admin/departments',
    '/admin/sales-import',
  ]);

  const views = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  assert.equal(views.includes('<select'), false);
  assert.equal(views.includes('Operations'), false);
  assert.match(views, /Overview/);
  assert.equal(views.includes('/admin/executive'), false);
  assert.equal(views.includes('ROI'), false);
  assert.match(views, /Suppliers/);
  assert.match(views, /Departments/);
  assert.match(views, /Sales CSV/);
  assert.match(views, /aria-label="Admin views"/);
  assert.match(views, /aria-current=\{active \? 'page' : undefined\}/);
  assert.match(views, /border-emerald-400 text-slate-50/);
  assert.match(views, /min-h-11/);
  assert.equal(/\bkitchen\b/i.test(views), false);
  assert.equal(/text-\[(?:8|9|10|11)px\]/.test(views), false);

  const header = readFileSync('components/features/admin/AdminSectionHeader.tsx', 'utf8');
  assert.match(header, /href="\/admin\/settings"/);
  assert.match(header, /aria-label="Settings"/);
  assert.match(header, />\s*Settings\s*</);
  assert.equal(/\bkitchen\b/i.test(header), false);
});

test('phone bar lists four destinations without a voice tab', () => {
  const bar = phoneBarItems(navItemsForRole('ADMIN'));
  assert.deepEqual(
    bar.map((item) => item.id),
    ['account', 'receive', 'inventory', 'production']
  );
});

test('location labels are display-only and deli is not called Production', () => {
  assert.equal(locationLabel('External_Vendor'), 'Vendor');
  assert.equal(locationLabel('Main_Storage'), 'Storage');
  assert.equal(locationLabel('Retail_Floor'), 'Sales floor');
  assert.equal(locationLabel('Kitchen_Prep'), 'Production');
  assert.equal(locationLabel('Deli_Grab_N_Go'), 'Deli Grab & Go');
  assert.equal(locationLabel('Customer_Out'), 'Sold');
  assert.equal(locationLabel('Waste_Bin'), 'Waste');
  assert.equal(locationLabel('Retail_Floor').includes('_'), false);
  assert.equal(locationLabel('Deli_Grab_N_Go').includes('Production'), false);
  assert.equal(ledgerLocationName(InventoryLocation.Deli_Grab_N_Go), 'Deli Grab & Go');
  assert.equal(ledgerLocationName(InventoryLocation.Kitchen_Prep), 'Kitchen Prep');
  assert.equal(ledgerLocationName(InventoryLocation.Main_Storage), 'Main Storage');
  assert.equal(ledgerLocationName(InventoryLocation.Retail_Floor), 'Retail Floor');
  assert.equal(ledgerLocationName(InventoryLocation.External_Vendor), 'External Vendor');
  assert.equal(ledgerLocationName(InventoryLocation.Customer_Out), 'Customer Out');
  assert.equal(ledgerLocationName(InventoryLocation.Waste_Bin), 'Waste Bin');
});

test('execute-batch footer uses a plain Make label', () => {
  assert.equal(batchActionLabel(20, 'TUB'), 'Make 20 tubs');
  assert.equal(batchActionLabel(1, 'TUB'), 'Make 1 tub');
  assert.equal(batchActionLabel(2, 'LOAF'), 'Make 2 loaves');
  const modal = readFileSync('components/features/recipes/RecipeProductionModal.tsx', 'utf8');
  assert.match(modal, /batchActionLabel\(/);
  assert.equal(modal.includes('Execute batch (+'), false);
  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  assert.equal(header.includes('Execute BOM'), false);
  assert.match(header, /Execute batch/);
  const catalogCard = readFileSync('components/features/recipes/RecipeCatalogCard.tsx', 'utf8');
  assert.equal(catalogCard.includes('Execute BOM'), false);
  assert.match(catalogCard, /Execute batch/);
});

test('/operations is a guarded permanent redirect to production', () => {
  const page = readFileSync('app/operations/page.tsx', 'utf8');
  const guardAt = page.indexOf("guardFreshPage('/operations')");
  const redirectAt = page.indexOf("permanentRedirect('/production')");
  assert.ok(guardAt !== -1 && redirectAt !== -1 && guardAt < redirectAt);
  assert.equal(page.includes('OperationsCenter'), false);
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    const items = navItemsForRole(role);
    assert.equal(
      items.some((item) => item.id === 'operations' || item.href === '/operations'),
      false,
      role
    );
  }
});

test('production header drops duplicate recipe stats and keeps 44px actions', () => {
  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  assert.equal(header.includes('<ProductionBomKpiBadges'), false);
  assert.equal(header.includes('Total recipes'), false);
  assert.equal(header.includes('Projected yield'), false);
  assert.equal(header.includes('Avg. margin'), false);
  assert.equal(/sm:min-h-10/.test(header), false);
  assert.equal(/\bkitchen\b/i.test(header), false);
  assert.match(header, /Production Dashboard/);
  assert.match(header, /role="toolbar"/);
  assert.match(header, /New BOM/);
  assert.match(header, /Execute batch/);
  assert.match(header, /Catalog/);
  assert.match(header, /Print labels/);
  assert.equal(header.includes('More production actions'), false);
  assert.match(header, /min-h-11/);
  assert.equal(header.includes('Active BOM in Production'), false);
  assert.equal(header.includes('Grab-n-Go Labels'), false);

  const dashboard = readFileSync('components/features/production/ProductionDashboard.tsx', 'utf8');
  assert.match(dashboard, /ProductionActiveBomPanel/);
  assert.equal(dashboard.includes('ProductionBomSection'), false);
  assert.equal(dashboard.includes('Active BOM in Production'), false);
  assert.match(dashboard, /setEditRecipeId\(recipe\.id\)/);
  assert.match(dashboard, /onExecuteBatch=\{/);
  assert.match(dashboard, /onScrollToCatalog=\{scrollToCatalog\}/);
  assert.match(dashboard, /ProductionRecipeCatalogSection/);

  const catalog = readFileSync(
    'components/features/production/ProductionRecipeCatalogSection.tsx',
    'utf8'
  );
  assert.match(catalog, /aria-label="Search recipe catalog"/);
  assert.match(catalog, /Full recipe catalog/);
  assert.equal(catalog.includes('Total recipes'), false);
  assert.equal(catalog.includes('Avg. margin'), false);
});

test('supplier directory uses tappable cards and a read-only detail dialog', () => {
  const src = readFileSync('components/features/suppliers/SupplierTable.tsx', 'utf8');
  const page = readFileSync('app/admin/suppliers/page.tsx', 'utf8');
  assert.equal(src.includes('<table'), false);
  assert.equal(src.includes('<th'), false);
  assert.equal(/\bkitchen\b/i.test(src), false);
  assert.match(src, /role="list"/);
  assert.match(src, /role="listitem"/);
  assert.match(src, /aria-haspopup="dialog"/);
  assert.match(src, /focus-visible:outline-solid/);
  assert.match(src, /focus-visible:outline-2/);
  assert.match(src, /min-h-11/);
  assert.match(src, /method: 'POST'/);
  assert.equal(src.includes("method: 'PUT'"), false);
  assert.equal(src.includes("method: 'DELETE'"), false);
  assert.match(src, /labelledBy="supplier-detail-title"/);
  assert.match(src, /Edit supplier/);
  assert.match(page, /SupplierDirectory/);
  assert.match(page, /listSuppliers\(/);
});

test('production keeps the live transfer panel', () => {
  const production = readFileSync(
    'components/features/production/ProductionFloorTransfersSection.tsx',
    'utf8'
  );
  assert.equal(production.includes('KitchenFloorInbox'), false);
  assert.match(production, /Live floor & prep transfers/);
  assert.match(production, /LiveSubInventoryTransfers/);
});
