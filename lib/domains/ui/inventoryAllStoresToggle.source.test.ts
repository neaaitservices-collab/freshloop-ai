import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('inventory page renders the store scope toggle', () => {
  const page = readFileSync('app/inventory/page.tsx', 'utf8');
  assert.match(page, /InventoryStoreScopeToggle/);
});

test('all-stores inventory panel defaults to the admin api path', () => {
  const panel = readFileSync('components/features/admin/AllStoresInventoryPanel.tsx', 'utf8');
  assert.match(panel, /apiPath = '\/api\/admin\/inventory\/all-stores'/);
});

test('inventory store scope toggle does not import CaseBoard', () => {
  const toggle = readFileSync(
    'components/features/inventory/InventoryStoreScopeToggle.tsx',
    'utf8'
  );
  assert.equal(toggle.includes('CaseBoard'), false);
});

test('operational store switcher lists concrete stores by default', () => {
  const bar = readFileSync('components/features/stores/OperationalStoreSwitcher.tsx', 'utf8');
  assert.match(bar, /allowAllStores/);
  assert.match(bar, /All stores/);
  assert.equal(bar.includes('Manage stores'), false);
  assert.match(bar, /\/api\/stores\/active/);
});
