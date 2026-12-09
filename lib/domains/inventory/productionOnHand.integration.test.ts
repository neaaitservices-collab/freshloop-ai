import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import {
  getStockLevels,
  loadProductionInStockLevels,
  type StockLevel,
} from '@/lib/domains/inventory/stock';
import { filterLevelsWithAnyStock } from '@/lib/domains/inventory/subInventoryView';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function picked(row: StockLevel) {
  return {
    onHand: row.onHand,
    onHandCases: row.onHandCases,
    kitchenPrepQty: row.kitchenPrepQty,
    productionQty: row.productionQty ?? 0,
    unitCost: row.unitCost,
    expirationDate: iso(row.expirationDate),
    lastReceiptAt: iso(row.lastReceiptAt),
    daysRemaining: row.daysRemaining,
    hasStockHistory: row.hasStockHistory === true,
  };
}

test('production on-hand matches the legacy stock query', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `prod-onhand-${Date.now()}`;
  const older = new Date('2026-01-01T15:00:00.000Z');
  const middle = new Date('2026-04-01T15:00:00.000Z');
  const newer = new Date('2026-08-01T15:00:00.000Z');
  const earlyExpiry = new Date('2030-01-15T00:00:00.000Z');
  const latestExpiry = new Date('2027-03-01T00:00:00.000Z');

  const retail = await prisma.product.create({
    data: {
      name: `Retail ${stamp}`,
      supplier: `A-${stamp}`,
      department: 'PRODUCE',
      standardCost: 1.25,
      retailPrice: 3,
      shelfLifeDays: 9,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  const kitchen = await prisma.product.create({
    data: {
      name: `Kitchen ${stamp}`,
      supplier: `B-${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  const produced = await prisma.product.create({
    data: {
      name: `Produced ${stamp}`,
      supplier: `C-${stamp}`,
      department: 'DELI_KITCHEN',
      standardCost: 3,
      retailPrice: 6,
      casePackSize: 1,
      unitType: 'UNIT',
      isManufactured: true,
    },
  });
  const dust = await prisma.product.create({
    data: {
      name: `Dust ${stamp}`,
      supplier: `D-${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  const empty = await prisma.product.create({
    data: {
      name: `Empty ${stamp}`,
      supplier: `E-${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
    },
  });
  const inactive = await prisma.product.create({
    data: {
      name: `Inactive ${stamp}`,
      supplier: `F-${stamp}`,
      department: 'PRODUCE',
      standardCost: 1,
      retailPrice: 2,
      casePackSize: 1,
      unitType: 'UNIT',
      catalogActive: false,
    },
  });

  const ids = [retail.id, kitchen.id, produced.id, dust.id, empty.id, inactive.id];
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: retail.id,
        staffId: `staff-${stamp}`,
        qtyChange: 8,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1.25,
        timestamp: older,
        expirationDate: earlyExpiry,
        referenceId: `RCV-${stamp}`,
      },
      {
        productId: retail.id,
        staffId: `staff-${stamp}`,
        qtyChange: 2,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1.25,
        timestamp: middle,
        expirationDate: null,
        referenceId: `RCV2-${stamp}`,
      },
      {
        productId: retail.id,
        staffId: `staff-${stamp}`,
        qtyChange: -3,
        transactionType: 'Sale',
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 3,
        timestamp: newer,
        expirationDate: latestExpiry,
        referenceId: `SALE-${stamp}`,
      },
      {
        productId: kitchen.id,
        staffId: `staff-${stamp}`,
        qtyChange: 4,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Kitchen_Prep,
        unitCostAtTime: 2,
        timestamp: older,
        expirationDate: earlyExpiry,
      },
      {
        productId: produced.id,
        staffId: `staff-${stamp}`,
        qtyChange: 2.5,
        transactionType: 'Production_Output',
        fromLocation: InventoryLocation.Kitchen_Prep,
        toLocation: InventoryLocation.Deli_Grab_N_Go,
        unitCostAtTime: 3,
        timestamp: middle,
        expirationDate: latestExpiry,
      },
      {
        productId: dust.id,
        staffId: `staff-${stamp}`,
        qtyChange: 0.00005,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1,
        timestamp: older,
      },
      {
        productId: inactive.id,
        staffId: `staff-${stamp}`,
        qtyChange: 6,
        transactionType: 'Receive',
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1,
        timestamp: older,
        expirationDate: earlyExpiry,
      },
    ],
  });

  invalidateInventoryCaches();
  const legacy = filterLevelsWithAnyStock(await getStockLevels()).filter((row) =>
    ids.includes(row.productId)
  );
  const next = (await loadProductionInStockLevels()).filter((row) => ids.includes(row.productId));

  assert.deepEqual(
    next.map((row) => row.productId),
    legacy.map((row) => row.productId)
  );
  assert.equal(next.some((row) => row.productId === empty.id), false);
  assert.equal(next.some((row) => row.productId === dust.id), false);
  assert.equal(next.some((row) => row.productId === inactive.id), false);
  assert.equal(legacy.some((row) => row.productId === dust.id), false);

  const legacyById = new Map(legacy.map((row) => [row.productId, row]));
  for (const row of next) {
    assert.deepEqual(picked(row), picked(legacyById.get(row.productId)!), row.name);
    assert.equal(row.posSoldInWindow, undefined);
  }

  const retailRow = next.find((row) => row.productId === retail.id);
  assert.ok(retailRow);
  assert.equal(retailRow.onHand, 7);
  assert.equal(iso(retailRow.expirationDate), latestExpiry.toISOString());
  assert.equal(iso(retailRow.lastReceiptAt), middle.toISOString());

  const kitchenRow = next.find((row) => row.productId === kitchen.id);
  assert.ok(kitchenRow);
  assert.equal(kitchenRow.onHand, 0);
  assert.equal(kitchenRow.kitchenPrepQty, 4);

  const producedRow = next.find((row) => row.productId === produced.id);
  assert.ok(producedRow);
  assert.equal(producedRow.productionQty, 2.5);
});
