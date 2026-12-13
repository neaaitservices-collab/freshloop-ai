import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Department, InventoryLocation, TransactionType, UnitType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { mergeCatalogProducts, MergeProductsError } from '@/lib/domains/catalog/mergeProducts';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';

const hasDb = canRunDbIntegrationTests();

async function connectOrSkip(t: { skip: (message?: string) => void }): Promise<boolean> {
  if (!hasDb) {
    t.skip('Database unreachable.');
    return false;
  }
  try {
    await prisma.$connect();
    return true;
  } catch {
    t.skip('Database unreachable.');
    return false;
  }
}

async function seedSourceWithStock(sourceId: string): Promise<void> {
  const receiveRef = `MERGE-TST-${Date.now()}`;
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: sourceId,
      location: 'Retail_Floor',
      qty: 4,
      unitCostAtTime: 1,
      receiveReferenceId: receiveRef,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: sourceId,
        staffId: 'merge-test',
        qtyChange: 4,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1,
        referenceId: receiveRef,
      },
    });
  });
}

async function cleanupProducts(ids: string[]): Promise<void> {
  await prisma.inventoryLot.deleteMany({ where: { productId: { in: ids } } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
  await prisma.product.deleteMany({ where: { id: { in: ids } } });
}

test('mergeCatalogProducts rejects merging into self', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = Date.now();
  const product = await prisma.product.create({
    data: {
      name: `Merge self ${stamp}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      catalogActive: true,
    },
    select: { id: true },
  });
  t.after(async () => {
    await cleanupProducts([product.id]);
  });
  await assert.rejects(
    () =>
      mergeCatalogProducts(prisma, {
        sourceProductId: product.id,
        targetProductId: product.id,
        actorRole: 'ADMIN',
      }),
    MergeProductsError
  );
});

test('mergeCatalogProducts combines stock onto target and copies barcode', { skip: !hasDb }, async (t) => {
  if (!(await connectOrSkip(t))) return;
  const stamp = Date.now();
  const target = await prisma.product.create({
    data: {
      name: `Merge target ${stamp}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      catalogActive: true,
    },
    select: { id: true },
  });
  const source = await prisma.product.create({
    data: {
      name: `Merge source ${stamp}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      catalogActive: true,
      barcode: `2${String(stamp).slice(-10)}`,
    },
    select: { id: true },
  });
  t.after(async () => {
    await cleanupProducts([target.id, source.id]);
  });
  await seedSourceWithStock(source.id);

  const result = await mergeCatalogProducts(prisma, {
    sourceProductId: source.id,
    targetProductId: target.id,
    actorRole: 'STORE_MANAGER',
  });
  assert.ok((result.moved.inventory_lots ?? 0) >= 1);
  const onHand = await getCurrentStock(target.id, 'Retail_Floor');
  assert.ok(onHand >= 4);
  const targetRow = await prisma.product.findUnique({
    where: { id: target.id },
    select: { barcode: true },
  });
  assert.ok(targetRow?.barcode);
  const sourceRow = await prisma.product.findUnique({
    where: { id: source.id },
    select: { mergedIntoId: true, catalogActive: true },
  });
  assert.equal(sourceRow?.mergedIntoId, target.id);
  assert.equal(sourceRow?.catalogActive, false);
});