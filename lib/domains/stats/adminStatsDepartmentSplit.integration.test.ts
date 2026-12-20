import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma, VOLUMETRIC_SCRAP_REF_PREFIX } from '@/lib/domains/inventory/ledger';
import { getAdminPeriodFigures, invalidateStoreStats } from '@/lib/domains/stats/storeStats';
import { torontoRange } from '@/lib/domains/stats/storeTime';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test('statsByDepartment deltas align with waste and sales', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const range = torontoRange('2031-04-05', '2031-04-05');
  const stamp = `dept-split-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Dept split ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 10,
      shelfLifeDays: 4,
      unitType: 'UNIT',
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
    invalidateStoreStats();
  });

  invalidateStoreStats();
  const before = await getAdminPeriodFigures(range);
  const inside = new Date(range.startUtc.getTime() + 60 * 60 * 1000);
  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: 'dept-discard',
        qtyChange: -1,
        transactionType: TransactionType.Waste,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: 2,
        timestamp: inside,
      },
      {
        productId: product.id,
        staffId: 'dept-scrap',
        qtyChange: 0,
        transactionType: TransactionType.Waste,
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: 0,
        referenceId: `${VOLUMETRIC_SCRAP_REF_PREFIX}-${stamp}`,
        notes: 'volumetric scrap',
        scrapBucketCount: 2,
        timestamp: inside,
      },
      {
        productId: product.id,
        staffId: 'dept-sale',
        qtyChange: -1,
        transactionType: TransactionType.POS_Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        realizedLineRevenue: 12.34,
        timestamp: inside,
      },
    ],
  });

  invalidateStoreStats();
  const period = await getAdminPeriodFigures(range);
  assert.ok(period.statsByDepartment);
  const produce = period.statsByDepartment.find((r) => r.id === 'produce');
  const kitchen = period.statsByDepartment.find((r) => r.id === 'kitchen');
  const beforeProduce = before.statsByDepartment?.find((r) => r.id === 'produce');
  const beforeKitchen = before.statsByDepartment?.find((r) => r.id === 'kitchen');
  assert.equal(
    Number(((produce?.discardDollars ?? 0) - (beforeProduce?.discardDollars ?? 0)).toFixed(2)),
    2
  );
  const kitchenScrapDelta =
    (kitchen?.scrapDollars ?? 0) - (beforeKitchen?.scrapDollars ?? 0);
  assert.equal(
    Number(kitchenScrapDelta.toFixed(2)),
    Number((period.scrapDollars - before.scrapDollars).toFixed(2))
  );
  const wasteDelta = period.wasteByDepartment.reduce((s, r) => s + r.dollars, 0)
    - before.wasteByDepartment.reduce((s, r) => s + r.dollars, 0);
  const splitDelta = period.statsByDepartment.reduce(
    (s, r) => s + r.discardDollars + r.scrapDollars,
    0
  ) - (before.statsByDepartment?.reduce((s, r) => s + r.discardDollars + r.scrapDollars, 0) ?? 0);
  assert.equal(Number(wasteDelta.toFixed(2)), Number(splitDelta.toFixed(2)));
  const salesDelta = Number(((period.sales ?? 0) - (before.sales ?? 0)).toFixed(2));
  const deptSalesDelta = period.statsByDepartment.reduce((s, r) => s + r.sales, 0)
    - (before.statsByDepartment?.reduce((s, r) => s + r.sales, 0) ?? 0);
  assert.equal(salesDelta, 12.34);
  assert.equal(Number(deptSalesDelta.toFixed(2)), 12.34);
  assert.equal('inventoryValue' in period, false);
  assert.equal(period.rescuedValue, before.rescuedValue);
});