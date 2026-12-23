import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

const TABLES = [
  'Inventory_Transactions',
  'inventory_lots',
  'inventory_items',
  'receiving_deliveries',
  'manufacturing_operations',
  'markdown_events',
  'vendor_invoices',
  'purchase_order_emails',
  'floor_bundle_promos',
] as const;

test('multistore migration: backfill, admin staff, triggers, and capability defaults', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const defaultStore = await prisma.store.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, hasRetailFloor: true, canTransferOut: true },
  });
  if (!defaultStore) {
    t.skip('no store row');
    return;
  }
  assert.equal(defaultStore.hasRetailFloor, true);
  assert.equal(defaultStore.canTransferOut, false);

  for (const table of TABLES) {
    const cols = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND column_name = 'store_id'`,
      table
    );
    assert.equal(cols.length, 1, `${table} missing store_id`);
  }

  const adminNull = await prisma.user.count({
    where: { role: 'ADMIN', storeId: { not: null } },
  });
  assert.equal(adminNull, 0);

  const product = await prisma.product.findFirst({ select: { id: true } });
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!product || !staff) {
    t.skip('no product or staff for trigger probe');
    return;
  }

  const explicitStore = await prisma.store.create({
    data: { slug: `ms-${Date.now()}`, name: 'MS probe' },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({
      where: { referenceId: { startsWith: 'MS-PROBE-' } },
    });
    await prisma.store.delete({ where: { id: explicitStore.id } }).catch(() => undefined);
  });

  const implicit = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: 0,
      transactionType: 'Adjustment',
      fromLocation: 'Retail_Floor',
      toLocation: 'Retail_Floor',
      unitCostAtTime: 1,
      referenceId: `MS-PROBE-DEFAULT-${Date.now()}`,
    },
    select: { storeId: true },
  });
  assert.equal(implicit.storeId, defaultStore.id);

  const explicit = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: 0,
      transactionType: 'Adjustment',
      fromLocation: 'Retail_Floor',
      toLocation: 'Retail_Floor',
      unitCostAtTime: 1,
      referenceId: `MS-PROBE-EXPLICIT-${Date.now()}`,
      storeId: explicitStore.id,
    },
    select: { storeId: true },
  });
  assert.equal(explicit.storeId, explicitStore.id);
});