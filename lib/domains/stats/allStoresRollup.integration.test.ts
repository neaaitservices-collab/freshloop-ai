import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { loadAllStoresRollup } from '@/lib/domains/stats/allStoresRollup';
import { prisma } from '@/lib/domains/inventory/ledger';
import { getAdminPeriodFigures, invalidateStoreStats } from '@/lib/domains/stats/storeStats';
import { torontoRange } from '@/lib/domains/stats/storeTime';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

function sumRollupSales(values: Array<number | null>): number {
  return values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
}

test('rollup per-store rows sum to total for additive sales', { skip: !hasDb }, async (t) => {
  const range = torontoRange('2032-06-01', '2032-06-01');
  const stamp = `rollup-${Date.now()}`;
  const storeB = await prisma.store.create({
    data: { name: `Rollup B ${stamp}`, slug: `rollup-b-${stamp}`, timezone: 'America/Toronto' },
  });
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const product = await prisma.product.create({
    data: {
      name: `Rollup sale ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 10,
      shelfLifeDays: 4,
      unitType: 'UNIT',
    },
  });
  const inside = new Date(range.startUtc.getTime() + 60 * 60 * 1000);
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
    invalidateStoreStats();
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: 'rollup-a',
        qtyChange: -1,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        realizedLineRevenue: 12,
        timestamp: inside,
        storeId: defaultStoreId,
      },
      {
        productId: product.id,
        staffId: 'rollup-b',
        qtyChange: -1,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        realizedLineRevenue: 20,
        timestamp: inside,
        storeId: storeB.id,
      },
    ],
  });

  invalidateStoreStats();
  const rollup = await loadAllStoresRollup(range);
  const unscoped = await getAdminPeriodFigures(range, { bypassCache: true }, { kind: 'all' });

  assert.equal(sumRollupSales(rollup.stores.map((row) => row.netSales)), rollup.total.netSales ?? 0);
  assert.equal(rollup.total.netSales, unscoped.sales);

  const rowDefault = rollup.stores.find((r) => r.storeId === defaultStoreId);
  const rowB = rollup.stores.find((r) => r.storeId === storeB.id);
  assert.equal(rowDefault?.netSales, 12);
  assert.equal(rowB?.netSales, 20);
});