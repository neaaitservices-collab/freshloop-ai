import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { navItemsForRole } from '@/lib/navigation/navItems';
import { phoneBarItems } from '@/lib/navigation/phoneNav';

test('admin phone bar lists Admin, Receive, Inventory, Orders, Production', () => {
  const bar = phoneBarItems(navItemsForRole('ADMIN'));
  assert.deepEqual(bar.map((item) => item.label), [
    'Admin',
    'Receive',
    'Inventory',
    'Orders',
    'Production',
  ]);
});

test('settings page drops the orders section but keeps staff and profile', () => {
  const page = readFileSync('app/admin/settings/page.tsx', 'utf8');
  assert.equal(page.includes('id="orders"'), false);
  assert.equal(page.includes('Open orders'), false);
  assert.equal(page.includes('Orders section on this page'), false);
  assert.match(page, /id="staff"/);
  assert.match(page, /ProfileForm/);
});

test('settings and POS card drop the Sales CSV fallback sentence', () => {
  const settings = readFileSync('app/admin/settings/page.tsx', 'utf8');
  const pos = readFileSync('components/features/admin/PosConnectionEntryCard.tsx', 'utf8');
  const fallback = 'Sales CSV stays available as a fallback.';
  assert.equal(settings.includes(fallback), false);
  assert.equal(pos.includes(fallback), false);
});

test('admin tabs drop Sales CSV page but keep CSV APIs and form', () => {
  const tabs = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  assert.equal(tabs.includes('Sales CSV'), false);
  assert.equal(tabs.includes('/admin/sales-import'), false);
  for (const path of [
    'app/admin/sales-import/page.tsx',
    'app/admin/sales-import/loading.tsx',
    'app/admin/sales-import/error.tsx',
  ]) {
    assert.equal(existsSync(path), false, path);
  }
  assert.equal(existsSync('components/features/admin/SalesImportForm.tsx'), true);
  for (const path of [
    'app/api/admin/sales-import/preview/route.ts',
    'app/api/admin/sales-import/confirm/route.ts',
    'app/api/admin/sales-import/mapping/route.ts',
  ]) {
    assert.equal(existsSync(path), true, path);
  }
});

test('Settings link sits on the admin tab row, not beside the heading', () => {
  const tabs = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  const header = readFileSync('components/features/admin/AdminSectionHeader.tsx', 'utf8');
  assert.match(tabs, /ADMIN_SETTINGS_TAB_HREF/);
  assert.match(tabs, />\s*Settings\s*</);
  assert.match(tabs, /href=\{ADMIN_SETTINGS_TAB_HREF\}/);
  assert.equal(header.includes('aria-label="Settings"'), false);
  assert.equal(header.includes('href="/admin/settings"'), false);
});

test('production mobile layout uses equal header buttons, aligned BOM stats, and nav padding', () => {
  const header = readFileSync('components/features/production/ProductionDashboardHeader.tsx', 'utf8');
  assert.match(header, /grid-cols-2/);
  assert.match(header, /col-span-2/);
  assert.match(header, /sm:col-span-1/);

  const bom = readFileSync('components/features/production/ProductionActiveBomPanel.tsx', 'utf8');
  assert.match(bom, /min-h-\[2\.5rem\]/);
  assert.match(bom, /leading-none/);
  assert.match(bom, /--freshloop-mobile-nav-h/);
});