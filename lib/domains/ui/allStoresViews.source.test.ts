import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('operational all-stores inventory route allows central inventory viewers only', () => {
  const route = readFileSync('app/api/inventory/all-stores/route.ts', 'utf8');
  assert.match(route, /requireAllStoresInventoryViewer/);
  assert.doesNotMatch(route, /getOperationalStoreForRequest/);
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

test('AdminStats wires all-stores view switch and panels', () => {
  const stats = readFileSync('components/features/admin/AdminStats.tsx', 'utf8');
  assert.match(stats, /AllStoresViewSwitch/);
  assert.match(stats, /AllStoresInventoryPanel/);
  assert.match(stats, /AllStoresInvoicesPanel/);
  assert.match(stats, /adminStatsScope === 'all'/);
  assert.match(stats, /adminStoreCount >= 2/);
  assert.match(stats, /AllStoresStatsPanel/);
  assert.match(stats, /allView === 'inventory'/);
  assert.match(stats, /allView === 'invoices'/);
});

test('AdminViewTabs spans full width on mobile', () => {
  const tabs = readFileSync('components/features/admin/AdminViewTabs.tsx', 'utf8');
  assert.match(tabs, /max-sm:w-full max-sm:justify-between/);
  assert.match(tabs, /max-sm:mr-0/);
});

test('all-stores panels switch store before navigation', () => {
  const inventory = readFileSync('components/features/admin/AllStoresInventoryPanel.tsx', 'utf8');
  assert.match(inventory, /switchStore/);
  assert.match(inventory, /ok === true/);
  assert.match(inventory, /router\.push\('\/inventory'\)/);

  const invoices = readFileSync('components/features/admin/AllStoresInvoicesPanel.tsx', 'utf8');
  assert.match(invoices, /switchStore/);
  assert.match(invoices, /ok !== true/);
  assert.match(invoices, /router\.push\(`\/admin\/invoices\//);
  assert.match(invoices, /router\.push\('\/receive'\)/);
});