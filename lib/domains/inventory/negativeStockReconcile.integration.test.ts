import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, UnitType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { postCountGainPair } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import { recordProductSale } from '@/lib/domains/inventory/recordSale';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);
const staffId = 'neg-stock-reconcile-test';
const floor = InventoryLocation.Retail_Floor;

async function cleanupProduct(productId: string): Promise<void> {
  await prisma.inventoryLot.deleteMany({ where: { productId } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId } });
  await prisma.ledgerIdempotencyKey.deleteMany({
    where: { key: { startsWith: `sale:test-${productId}` } },
  });
  await prisma.product.delete({ where: { id: productId } }).catch(() => undefined);
}

async function createTestProduct(stamp: string) {
  return prisma.product.create({
    data: {
      name: `Neg reconcile ${stamp}`,
      department: 'PRODUCE',
      unitType: UnitType.UNIT,
      standardCost: 2,
      retailPrice: 5,
      catalogActive: true,
      shelfLifeDays: 7,
    },
  });
}

async function openLotSum(productId: string): Promise<number> {
  const rows = await prisma.inventoryLot.findMany({
    where: { productId, location: floor, qtyRemaining: { gt: 0 } },
    select: { qtyRemaining: true },
  });
  return Number(rows.reduce((sum, row) => sum + row.qtyRemaining, 0).toFixed(4));
}

test('count gain onto negative floor stock reconciles open lot qtyRemaining', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `gain-full-${Date.now()}`;
  const product = await createTestProduct(stamp);
  t.after(async () => cleanupProduct(product.id));

  await recordProductSale({
    productId: product.id,
    quantity: 5,
    staffId,
    location: 'floor',
    allowNegativeStock: true,
    referenceId: `sale:test-${product.id}-1`,
  });
  assert.equal(await getCurrentStock(product.id, floor), -5);

  const referenceId = `count-gain-${stamp}`;
  const countLineId = `line-${stamp}`;
  await prisma.$transaction((tx) =>
    postCountGainPair(tx, {
      productId: product.id,
      staffId,
      location: floor,
      qty: 8,
      unitCost: 2,
      referenceId,
      countLineId,
    })
  );

  assert.equal(await getCurrentStock(product.id, floor), 3);
  const openLots = await prisma.inventoryLot.findMany({
    where: { productId: product.id, location: floor, qtyRemaining: { gt: 0 } },
  });
  assert.equal(openLots.length, 1);
  assert.equal(openLots[0]?.qtyRemaining, 3);
  assert.equal(await openLotSum(product.id), 3);
});

test('partial count gain onto negative floor leaves zero open lots', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `gain-part-${Date.now()}`;
  const product = await createTestProduct(stamp);
  t.after(async () => cleanupProduct(product.id));

  await recordProductSale({
    productId: product.id,
    quantity: 5,
    staffId,
    location: 'floor',
    allowNegativeStock: true,
    referenceId: `sale:test-${product.id}-2`,
  });
  assert.equal(await getCurrentStock(product.id, floor), -5);

  const referenceId = `count-gain-${stamp}`;
  const countLineId = `line-${stamp}`;
  const gainRef = `${referenceId}-gain`;
  await prisma.$transaction((tx) =>
    postCountGainPair(tx, {
      productId: product.id,
      staffId,
      location: floor,
      qty: 3,
      unitCost: 2,
      referenceId,
      countLineId,
    })
  );

  assert.equal(await getCurrentStock(product.id, floor), -2);
  const openLots = await prisma.inventoryLot.findMany({
    where: { productId: product.id, location: floor, qtyRemaining: { gt: 0 } },
  });
  assert.equal(openLots.length, 0);
  assert.equal(await openLotSum(product.id), 0);
  const zeroLot = await prisma.inventoryLot.findFirst({
    where: { productId: product.id, location: floor, receiveReferenceId: gainRef },
  });
  assert.ok(zeroLot);
  assert.equal(zeroLot.qtyRemaining, 0);
});