import assert from 'node:assert/strict';
import test from 'node:test';
import { TransactionType } from '@prisma/client';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import {
  getStockLevel,
  postReceipt,
  shopperShelfCases,
  shopperShelfUnits,
  updateCase,
} from '@/lib/domains/inventory/stock';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

async function connectOrSkip(t: { skip: (reason?: string) => void }): Promise<boolean> {
  try {
    await prisma.$connect();
    return true;
  } catch {
    t.skip('Database unreachable.');
    return false;
  }
}

test(
  'updateCase kg→lb multiplier keeps one case and rescales units to about 22.05',
  { skip: !hasDb },
  async (t) => {
    if (!(await connectOrSkip(t))) return;

    const stamp = `mult-rescale-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Multiplier rescale ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 10,
        receivePackSize: 10,
        splitFactor: 1,
        yieldMultiplier: 1,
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

    const receipt = await postReceipt({
      itemName: product.name,
      productId: product.id,
      casesReceived: 1,
      caseCost: 10,
      packSize: 10,
      splitFactor: 1,
      retailPrice: 2,
      staffId: `staff-${stamp}`,
      department: 'PRODUCE',
      supplier: 'Dock',
    });
    assert.equal(receipt.posted, true);

    const before = await getStockLevel(product.id);
    assert.equal(shopperShelfUnits(before), 10);
    assert.equal(shopperShelfCases(before), 1);

    await updateCase({
      productId: product.id,
      packSize: 10,
      splitFactor: 1,
      retailUnit: 'lb',
      yieldMultiplier: 2.20462,
      packMeasureUnit: 'kg',
      yieldMeasureUnit: 'lb',
    });

    const onHand = await getCurrentStock(product.id);
    assert.equal(Number(onHand.toFixed(2)), 22.05);

    const level = await getStockLevel(product.id);
    assert.equal(level.onHandCases, 1);
    assert.equal(Number(level.onHand.toFixed(2)), 22.05);
    assert.equal(Number(shopperShelfUnits(level).toFixed(2)), 22.05);
    assert.equal(Number(shopperShelfCases(level).toFixed(2)), 1);
  }
);

test(
  'updateCase with unchanged multiplier and pack writes no ledger rows',
  { skip: !hasDb },
  async (t) => {
    if (!(await connectOrSkip(t))) return;

    const stamp = `mult-noop-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Multiplier noop ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 10,
        receivePackSize: 10,
        splitFactor: 1,
        yieldMultiplier: 1,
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

    await postReceipt({
      itemName: product.name,
      productId: product.id,
      casesReceived: 1,
      caseCost: 10,
      packSize: 10,
      splitFactor: 1,
      retailPrice: 2,
      staffId: `staff-${stamp}`,
      department: 'PRODUCE',
      supplier: 'Dock',
    });

    const ledgerBefore = await prisma.inventoryTransaction.count({
      where: { productId: product.id },
    });
    const unitsBefore = await getCurrentStock(product.id);

    await updateCase({
      productId: product.id,
      packSize: 10,
      splitFactor: 1,
      retailUnit: 'units',
      yieldMultiplier: 1,
    });

    const ledgerAfter = await prisma.inventoryTransaction.count({
      where: { productId: product.id },
    });
    assert.equal(ledgerAfter, ledgerBefore);
    assert.equal(Number((await getCurrentStock(product.id)).toFixed(4)), Number(unitsBefore.toFixed(4)));

    const packAdjustments = await prisma.inventoryTransaction.count({
      where: {
        productId: product.id,
        transactionType: TransactionType.Adjustment,
        notes: { contains: 'Pack size' },
      },
    });
    assert.equal(packAdjustments, 0);
  }
);

test(
  'pack 48→24 with unchanged multiplier keeps existing rescale behaviour',
  { skip: !hasDb },
  async (t) => {
    if (!(await connectOrSkip(t))) return;

    const stamp = `mult-pack-halve-${Date.now()}`;
    const product = await prisma.product.create({
      data: {
        name: `Pack halve multiplier ${stamp}`,
        department: 'PRODUCE',
        casePackSize: 48,
        receivePackSize: 48,
        splitFactor: 1,
        yieldMultiplier: 1,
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

    await postReceipt({
      itemName: product.name,
      productId: product.id,
      casesReceived: 2,
      caseCost: 48,
      packSize: 48,
      splitFactor: 1,
      retailPrice: 2,
      staffId: `staff-${stamp}`,
      department: 'PRODUCE',
      supplier: 'Dock',
    });

    await updateCase({
      productId: product.id,
      packSize: 24,
      splitFactor: 1,
      retailUnit: 'units',
      yieldMultiplier: 1,
    });

    const level = await getStockLevel(product.id);
    assert.equal(shopperShelfUnits(level), 48);
    assert.equal(shopperShelfCases(level), 2);
  }
);
