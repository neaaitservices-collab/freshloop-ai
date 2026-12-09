import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { ledgerLocationName } from '@/lib/domains/inventory/ledgerLocationName';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import { batchActionLabel } from '@/lib/domains/manufacturing/batchActionLabel';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { phoneBarItems, PHONE_NAV_HOMES, visiblePhoneNavItems } from '@/lib/navigation/phoneNav';
import {
  isAdminViewTabActive,
  pushAdminView,
  selectedAdminViewHref,
} from '@/components/features/admin/AdminViewTabs';

test('phone nav is Admin, Receive, Inventory, Production, and Voice', () => {
  for (const role of ['ADMIN', 'STORE_MANAGER'] as const) {
    const bar = phoneBarItems(navItemsForRole(role), true);
    assert.deepEqual(
      bar.map((item) => item.label),
      ['Admin', 'Receive', 'Inventory', 'Production', 'Voice'],
      role
    );
    assert.equal(bar.some((item) => item.label === 'Suppliers' || item.label === 'More'), false);
    assert.equal(bar.some((item) => item.href === '/orders'), false);
    assert.equal(bar.find((item) => item.id === 'inventory')?.href, '/inventory');
  }

  const receiving = phoneBarItems(navItemsForRole('RECEIVING_CLERK'), true);
  assert.deepEqual(
    receiving.map((item) => item.label),
    ['Profile', 'Receive', 'Stock']
  );
  assert.equal(receiving.some((item) => item.href === '/admin/suppliers'), false);

  const floor = phoneBarItems(navItemsForRole('FLOOR_STAFF'), true);
  assert.deepEqual(
    floor.map((item) => item.href ?? item.id),
    ['/profile', '/inventory/floor', 'voice']
  );

  const deli = phoneBarItems(navItemsForRole('DELI_CHEF'), true);
  assert.deepEqual(
    deli.map((item) => item.href ?? item.id),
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
  'components/features/voice/VoiceLoggerModal.tsx',
  'components/layout/Navigation.tsx',
];

test('phone polish screens use at least 12px text', () => {
  for (const file of PHONE_POLISH_FILES) {
    const source = readFileSync(file, 'utf8');
    assert.equal(/text-\[(?:8|9|10|11)px\]/.test(source), false, file);
  }
});

test('admin views are inline tabs for Overview, ROI, Suppliers, Departments, and Sales CSV', () => {
  assert.equal(selectedAdminViewHref('/admin'), '/admin');
  assert.equal(selectedAdminViewHref('/admin/executive'), '/admin/executive');
  assert.equal(selectedAdminViewHref('/admin/executive/detail'), '/admin/executive');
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
  pushAdminView(push, '/admin/executive');
  pushAdminView(push, '/admin/departments');
  pushAdminView(push, '/admin/sales-import');
  assert.deepEqual(pushed, [
    '/admin',
    '/admin/suppliers',
    '/admin/executive',
    '/admin/departments',
    '/admin/sales-import',
  ]);

  const views = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  assert.equal(views.includes('<select'), false);
  assert.equal(views.includes('Operations'), false);
  assert.match(views, /Overview/);
  assert.match(views, /ROI/);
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

test('phone nav omits Voice when there is no handler', () => {
  const admin = navItemsForRole('ADMIN');
  assert.equal(admin.some((item) => item.voice), true);
  const hidden = visiblePhoneNavItems(admin, false);
  assert.equal(hidden.some((item) => item.voice), false);
  assert.equal(hidden.length, admin.length - 1);
  const shown = visiblePhoneNavItems(admin, true);
  assert.equal(shown.some((item) => item.id === 'voice'), true);
  const bar = phoneBarItems(hidden, false);
  assert.equal(bar.some((item) => item.voice), false);
  assert.equal(bar.some((item) => item.id === 'voice'), false);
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
  const bom = readFileSync('components/features/production/ProductionActiveBomPanel.tsx', 'utf8');
  assert.equal(bom.includes('Execute BOM'), false);
  assert.match(bom, /Execute batch/);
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
  assert.match(header, /Voice note/);
  assert.match(header, /Catalog/);
  assert.match(header, /More production actions/);
  assert.match(header, /min-h-11/);

  const bom = readFileSync('components/features/production/ProductionActiveBomPanel.tsx', 'utf8');
  assert.match(bom, /Total recipes/);
  assert.match(bom, /Below par/);
  assert.match(bom, /projected yield/i);
  assert.match(bom, /Avg\. margin/);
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
