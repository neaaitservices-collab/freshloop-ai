import assert from 'node:assert/strict';
import test from 'node:test';
import { TransactionType } from '@prisma/client';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { rescaleOnHandForPackChange } from '@/lib/domains/inventory/packSizeRescale';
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

test('pack rescale 1→24 after 1 case receive keeps one case on shelf', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `pack-rescale-1-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Pack rescale ${stamp}`,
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

  const receipt = await postReceipt({
    itemName: product.name,
    productId: product.id,
    casesReceived: 1,
    caseCost: 1,
    packSize: 1,
    splitFactor: 1,
    retailPrice: 2,
    staffId: `staff-${stamp}`,
    department: 'PRODUCE',
    supplier: 'Dock',
  });
  assert.equal(receipt.posted, true);

  const beforeLedger = await prisma.inventoryTransaction.count({
    where: { productId: product.id, transactionType: TransactionType.Adjustment },
  });

  await updateCase({
    productId: product.id,
    packSize: 24,
    splitFactor: 1,
    retailUnit: 'units',
  });

  const onHand = await getCurrentStock(product.id);
  assert.equal(Number(onHand.toFixed(4)), 24);

  const lots = await prisma.inventoryLot.findMany({
    where: { productId: product.id, qtyRemaining: { gt: 0 } },
  });
  assert.equal(lots.length, 1);
  assert.equal(Number(lots[0].qtyRemaining.toFixed(4)), 24);

  const adjustments = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      transactionType: TransactionType.Adjustment,
      notes: { contains: 'Pack size' },
    },
  });
  assert.equal(adjustments.length - beforeLedger, 1);
  assert.match(adjustments[0].notes ?? '', /kept 1 cases/i);
  assert.equal(Number(adjustments[0].snapshotPackSize), 24);

  const level = await getStockLevel(product.id);
  assert.equal(shopperShelfUnits(level), 24);
  assert.equal(shopperShelfCases(level), 1);
});

test('pack rescale 24→12 keeps two cases (24 units)', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `pack-rescale-2-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Pack halve ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 24,
      receivePackSize: 24,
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

  await postReceipt({
    itemName: product.name,
    productId: product.id,
    casesReceived: 2,
    caseCost: 48,
    packSize: 24,
    splitFactor: 1,
    retailPrice: 2,
    staffId: `staff-${stamp}`,
    department: 'PRODUCE',
    supplier: 'Dock',
  });

  await updateCase({
    productId: product.id,
    packSize: 12,
    splitFactor: 1,
    retailUnit: 'units',
  });

  const level = await getStockLevel(product.id);
  assert.equal(shopperShelfUnits(level), 24);
  assert.equal(shopperShelfCases(level), 2);
});

test('pack rescale skips ledger when on-hand is zero', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `pack-rescale-0-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Pack zero ${stamp}`,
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
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  await updateCase({
    productId: product.id,
    packSize: 12,
    splitFactor: 1,
    retailUnit: 'units',
  });

  const adjustments = await prisma.inventoryTransaction.count({
    where: {
      productId: product.id,
      transactionType: TransactionType.Adjustment,
      notes: { contains: 'Pack size' },
    },
  });
  assert.equal(adjustments, 0);

  const stored = await prisma.product.findUnique({
    where: { id: product.id },
    select: { casePackSize: true },
  });
  assert.equal(stored?.casePackSize, 12);
});

test('price-only updateCase does not rescale units or write pack ledger', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `pack-price-only-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Pack price ${stamp}`,
      department: 'PRODUCE',
      casePackSize: 12,
      receivePackSize: 12,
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

  await postReceipt({
    itemName: product.name,
    productId: product.id,
    casesReceived: 1,
    caseCost: 12,
    packSize: 12,
    splitFactor: 1,
    retailPrice: 2,
    staffId: `staff-${stamp}`,
    department: 'PRODUCE',
    supplier: 'Dock',
  });

  const unitsBefore = await getCurrentStock(product.id);

  await updateCase({
    productId: product.id,
    packSize: 12,
    splitFactor: 1,
    retailUnit: 'units',
    retailPrice: 3,
  });

  assert.equal(Number((await getCurrentStock(product.id)).toFixed(4)), Number(unitsBefore.toFixed(4)));

  const packAdjustments = await prisma.inventoryTransaction.count({
    where: {
      productId: product.id,
      transactionType: TransactionType.Adjustment,
      notes: { contains: 'Pack size' },
    },
  });
  assert.equal(packAdjustments, 0);
});

test('rescale rolls back when the transaction aborts', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `pack-rollback-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Pack rollback ${stamp}`,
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

  await postReceipt({
    itemName: product.name,
    productId: product.id,
    casesReceived: 1,
    caseCost: 1,
    packSize: 1,
    splitFactor: 1,
    retailPrice: 2,
    staffId: `staff-${stamp}`,
    department: 'PRODUCE',
    supplier: 'Dock',
  });

  const err = await prisma
    .$transaction(async (tx) => {
      await rescaleOnHandForPackChange(tx, product.id, 1, 24);
      throw new Error('FORCE_ROLLBACK');
    })
    .catch((e: unknown) => e);

  assert.ok(err instanceof Error);
  assert.equal(err.message, 'FORCE_ROLLBACK');

  assert.equal(Number((await getCurrentStock(product.id)).toFixed(4)), 1);
  const stored = await prisma.product.findUnique({
    where: { id: product.id },
    select: { casePackSize: true },
  });
  assert.equal(stored?.casePackSize, 1);

  const packRows = await prisma.inventoryTransaction.count({
    where: {
      productId: product.id,
      notes: { contains: 'Pack size' },
    },
  });
  assert.equal(packRows, 0);
});

test('updateCase keeps pack and units when the interactive transaction aborts', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;

  const stamp = `pack-update-rollback-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Pack update rollback ${stamp}`,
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

  await postReceipt({
    itemName: product.name,
    productId: product.id,
    casesReceived: 1,
    caseCost: 1,
    packSize: 1,
    splitFactor: 1,
    retailPrice: 2,
    staffId: `staff-${stamp}`,
    department: 'PRODUCE',
    supplier: 'Dock',
  });

  const err = await prisma
    .$transaction(async (tx) => {
      await rescaleOnHandForPackChange(tx, product.id, 1, 24);
      await tx.product.update({
        where: { id: product.id },
        data: { casePackSize: 24, receivePackSize: 24, splitFactor: 1 },
      });
      throw new Error('SIMULATED_LEDGER_FAILURE');
    })
    .catch((e: unknown) => e);

  assert.ok(err instanceof Error);
  assert.equal(err.message, 'SIMULATED_LEDGER_FAILURE');

  assert.equal(Number((await getCurrentStock(product.id)).toFixed(4)), 1);
  const stored = await prisma.product.findUnique({
    where: { id: product.id },
    select: { casePackSize: true },
  });
  assert.equal(stored?.casePackSize, 1);
  const packRows = await prisma.inventoryTransaction.count({
    where: { productId: product.id, notes: { contains: 'Pack size' } },
  });
  assert.equal(packRows, 0);
});