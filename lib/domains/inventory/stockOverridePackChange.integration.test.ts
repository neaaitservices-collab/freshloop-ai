import assert from 'node:assert/strict';
import test from 'node:test';
import { TransactionType } from '@prisma/client';
import { prisma, readShelfOnHandPair } from '@/lib/domains/inventory/ledger';
import {
  getStockLevel,
  postReceipt,
  setStockCases,
  shopperShelfCases,
  shopperShelfUnits,
  updateCase,
} from '@/lib/domains/inventory/stock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

test(
  'pack change then receive then override uses current pack for units and cases',
  { skip: !hasDb },
  async (t) => {
    try {
      await prisma.$connect();
    } catch {
      t.skip('Database unreachable.');
      return;
    }

    const stamp = `pack-change-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Pack change ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 1,
        receivePackSize: 1,
        splitFactor: 1,
        standardCost: 1,
        retailPrice: 2,
        shelfLifeDays: 7,
      },
    });

    t.after(async () => {
      await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
      await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
      await prisma.product.delete({ where: { id: product.id } });
    });

    const first = await postReceipt({
      itemName: product.name,
      productId: product.id,
      casesReceived: 2,
      caseCost: 2,
      packSize: 1,
      splitFactor: 1,
      retailPrice: 2,
      staffId: `staff-${stamp}`,
      department: 'PRODUCE',
      supplier: 'Dock',
    });
    assert.equal(first.posted, true);
    if (first.posted) {
      assert.equal(first.unitsAdded, 2);
    }
    let shelf = await readShelfOnHandPair(product.id);
    assert.equal(Number((shelf.floor + shelf.deli).toFixed(2)), 2);

    await updateCase({
      productId: product.id,
      packSize: 12,
      splitFactor: 1,
      retailUnit: 'units',
      caseCost: 24,
      confirmUnitCostChange: true,
    });

    shelf = await readShelfOnHandPair(product.id);
    assert.equal(Number((shelf.floor + shelf.deli).toFixed(2)), 24);

    const second = await postReceipt({
      itemName: product.name,
      productId: product.id,
      casesReceived: 2,
      caseCost: 24,
      packSize: 12,
      splitFactor: 1,
      retailPrice: 2,
      staffId: `staff-${stamp}`,
      department: 'PRODUCE',
      supplier: 'Dock',
    });
    assert.equal(second.posted, true);
    if (second.posted) {
      assert.equal(second.unitsAdded, 24);
    }

    shelf = await readShelfOnHandPair(product.id);
    assert.equal(Number((shelf.floor + shelf.deli).toFixed(2)), 48);
    let level = await getStockLevel(product.id);
    assert.equal(shopperShelfUnits(level), 48);
    assert.equal(shopperShelfCases(level), 4);
    assert.ok(shopperShelfUnits(level) >= 0);
    assert.ok(shopperShelfCases(level) >= 0);

    const beforeOverride = await prisma.inventoryTransaction.count({
      where: { productId: product.id },
    });
    await setStockCases(product.id, 1, `mgr-${stamp}`, 'Manager');
    const shrink = await prisma.inventoryTransaction.findFirst({
      where: {
        productId: product.id,
        notes: { contains: 'Admin stock override: shrink' },
      },
      orderBy: { timestamp: 'desc' },
    });
    assert.ok(shrink);
    assert.equal(Number(shrink.qtyChange), -36);
    assert.equal(Number(shrink.qtyCases), Number((-36 / 12).toFixed(6)));
    assert.equal(shrink.transactionType, TransactionType.Adjustment);

    level = await getStockLevel(product.id);
    assert.equal(shopperShelfUnits(level), 12);
    assert.equal(shopperShelfCases(level), 1);
    assert.ok(shopperShelfUnits(level) >= 0);
    assert.ok(shopperShelfCases(level) >= 0);
    assert.ok(level.onHand >= 0);
    assert.ok(level.onHandCases >= 0);

    const afterFirstOverride = await prisma.inventoryTransaction.count({
      where: { productId: product.id },
    });
    assert.ok(afterFirstOverride > beforeOverride);

    await setStockCases(product.id, 1, `mgr-${stamp}-2`, 'Manager');
    const afterSecondOverride = await prisma.inventoryTransaction.count({
      where: { productId: product.id },
    });
    assert.equal(afterSecondOverride, afterFirstOverride);

    level = await getStockLevel(product.id);
    assert.equal(shopperShelfUnits(level), 12);
    assert.equal(shopperShelfCases(level), 1);
  }
);
