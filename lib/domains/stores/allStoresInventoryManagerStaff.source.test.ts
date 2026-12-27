import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { attachStaffStores } from '@/lib/domains/stores/staffStoreAssignment';
import type { StoreSummary } from '@/lib/domains/stores/activeStore';
import type { StaffUser } from '@/lib/utils/roles';

const storeA: StoreSummary = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  name: 'Store A',
  slug: 'a',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: true,
  createdAt: new Date(),
};
const storeB: StoreSummary = {
  id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  name: 'Store B',
  slug: 'b',
  timezone: 'America/Toronto',
  hasRetailFloor: true,
  canTransferOut: true,
  createdAt: new Date(),
};

test('staff modal offers All stores for inventory managers', () => {
  const modal = readFileSync('components/features/admin/StaffEmployeeModal.tsx', 'utf8');
  assert.match(modal, /All stores/);
  assert.match(modal, /INVENTORY_MANAGER/);
  assert.match(modal, /multiStore && storeSelectAdmin/);
});

test('staff create and update reject all-stores assignment for other roles', () => {
  const post = readFileSync('app/api/users/route.ts', 'utf8');
  const patch = readFileSync('app/api/users/[id]/route.ts', 'utf8');
  const message = 'Only an owner or an inventory manager can be assigned to all stores.';
  assert.equal(post.includes(message), true);
  assert.equal(patch.includes(message), true);
  assert.match(patch, /positionByLabel\(body\.position\)/);
  assert.match(patch, /resultingStaffRole/);
});

test('operational pages remount when the active store changes', () => {
  for (const file of ['app/inventory/page.tsx', 'app/receive/page.tsx', 'app/orders/page.tsx']) {
    const page = readFileSync(file, 'utf8');
    assert.match(page, /Fragment key=\{storeSwitcher\?\.activeStoreId \?\? 'single'\}/);
  }
});

test('attachStaffStores keeps a null store for inventory managers', () => {
  const user: StaffUser = {
    id: 'im-1',
    name: 'Ivy',
    email: 'ivy@test',
    position: 'Inventory',
    role: 'INVENTORY_MANAGER',
  };
  const out = attachStaffStores([user], new Map([['im-1', null]]), [storeA, storeB], true);
  assert.equal(out[0]?.storeId, null);
  assert.equal(out[0]?.storeName, 'All stores');
});

test('invoices panel pluralizes a single line', () => {
  const panel = readFileSync('components/features/admin/AllStoresInvoicesPanel.tsx', 'utf8');
  assert.match(panel, /lineCount === 1 \? 'line' : 'lines'/);
});
