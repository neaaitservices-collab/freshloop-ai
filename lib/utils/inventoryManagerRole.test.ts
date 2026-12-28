import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ROLES,
  ROLE_LABELS,
  canManageInventory,
  canPostReceiving,
  canVisit,
  homeForRole,
  isAdmin,
  isManager,
  roleAtOrAbove,
} from '@/lib/utils/roles';
import { positionForRole } from '@/lib/utils/positions';
import { navItemsForRole } from '@/lib/navigation/navItems';
import {
  canSaveLabelFormat,
  canStartCountSession,
  canViewPosConnection,
} from '@/lib/domains/auth/roleVisibility';

test('INVENTORY_MANAGER role wiring', () => {
  assert.ok(ROLES.includes('INVENTORY_MANAGER'));
  assert.equal(ROLE_LABELS.INVENTORY_MANAGER, 'Inventory manager');
  assert.equal(homeForRole('INVENTORY_MANAGER'), '/inventory');
  assert.equal(positionForRole('INVENTORY_MANAGER').label, 'Inventory');

  assert.equal(roleAtOrAbove('STORE_MANAGER', 'INVENTORY_MANAGER'), true);
  assert.equal(roleAtOrAbove('INVENTORY_MANAGER', 'STORE_MANAGER'), false);
  assert.equal(roleAtOrAbove('INVENTORY_MANAGER', 'ADMIN'), true);

  assert.equal(isManager('INVENTORY_MANAGER'), false);
  assert.equal(isAdmin('INVENTORY_MANAGER'), false);
  assert.equal(canManageInventory('INVENTORY_MANAGER'), true);
  assert.equal(canPostReceiving('INVENTORY_MANAGER'), true);
  assert.equal(canPostReceiving('RECEIVING_CLERK'), false);

  for (const path of [
    '/receive',
    '/inventory',
    '/inventory/floor',
    '/inventory/counts',
    '/orders',
    '/profile',
    '/admin/invoices',
  ]) {
    assert.equal(canVisit('INVENTORY_MANAGER', path), true, path);
  }
  for (const path of ['/production', '/kitchen', '/recipes']) {
    assert.equal(canVisit('INVENTORY_MANAGER', path), false, path);
  }
  assert.equal(canVisit('INVENTORY_MANAGER', '/admin/suppliers'), true);
  for (const path of [
    '/admin',
    '/admin/settings',
    '/admin/executive',
    '/operations',
  ]) {
    assert.equal(canVisit('INVENTORY_MANAGER', path), false, path);
  }

  const hrefs = navItemsForRole('INVENTORY_MANAGER').flatMap((item) =>
    item.href ? [item.href] : []
  );
  assert.ok(hrefs.includes('/receive'));
  assert.ok(hrefs.includes('/inventory'));
  assert.ok(hrefs.includes('/orders'));
  assert.ok(hrefs.includes('/admin/suppliers'));
  assert.ok(hrefs.includes('/profile'));
  assert.equal(hrefs.includes('/production'), false);

  assert.equal(canStartCountSession('INVENTORY_MANAGER'), true);
  assert.equal(canViewPosConnection('INVENTORY_MANAGER'), false);
  assert.equal(canSaveLabelFormat('INVENTORY_MANAGER'), false);
});

test('receiving segregation and guard source wiring', () => {
  const invoiceOcr = readFileSync('app/api/invoice-ocr/route.ts', 'utf8');
  assert.match(invoiceOcr, /canPostReceiving\(actor\.role\)/);
  assert.match(invoiceOcr, /Only an inventory manager, store manager, or admin can post invoices to inventory/);
  assert.match(invoiceOcr, /status: 403/);

  const pending = readFileSync('app/api/receiving-invoices/pending-drafts/route.ts', 'utf8');
  const openDraft = readFileSync('app/api/receiving-invoices/open-draft/route.ts', 'utf8');
  const receivingLogs = readFileSync('app/api/receiving-logs/route.ts', 'utf8');
  const receivingBatch = readFileSync('app/api/receiving-logs/batch/route.ts', 'utf8');
  for (const source of [pending, openDraft, receivingLogs, receivingBatch]) {
    assert.match(source, /requireReceivingPostStaff/);
  }

  const buyList = readFileSync('app/api/orders/buy-list/route.ts', 'utf8');
  const poEmail = readFileSync('app/api/orders/purchase-order-email/route.ts', 'utf8');
  assert.match(buyList, /requireInventoryManagerStaff/);
  assert.match(poEmail, /requireInventoryManagerStaff/);

  const adminStats = readFileSync('app/api/admin/stats/route.ts', 'utf8');
  const users = readFileSync('app/api/users/route.ts', 'utf8');
  assert.match(adminStats, /requireManagerStaff/);
  assert.match(users, /requireManagerStaff/);
  assert.doesNotMatch(adminStats, /requireInventoryManagerStaff/);
  assert.doesNotMatch(users, /requireInventoryManagerStaff/);

  const pendingUi = readFileSync('components/features/receive/PendingInvoiceQueue.tsx', 'utf8');
  assert.match(pendingUi, /canDiscard/);

  const scanSheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  assert.match(scanSheet, /Waiting for manager review — stock posts after a manager confirms\./);
});