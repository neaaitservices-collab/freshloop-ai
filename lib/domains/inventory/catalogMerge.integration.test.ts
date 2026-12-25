import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import {
  catalogMergeReferenceId,
  mergeCatalogSkusWithLedger,
} from '@/lib/domains/inventory/catalogMerge';
import {
  canRunDbIntegrationTests,
  catalogMergeIntegrationSkip,
  connectIntegrationDbOrSkip,
  isCiTestRun,
} from '@/lib/testing/databaseTestGuard';
import { prisma } from '@/lib/domains/inventory/ledger';
import { readLocationOnHand } from '@/lib/domains/inventory/lots';
import { postProductReceipt } from '@/lib/domains/inventory/stock';

const MERGE_LOCATIONS: InventoryLocation[] = [
  InventoryLocation.Retail_Floor,
  InventoryLocation.Kitchen_Prep,
  InventoryLocation.Deli_Grab_N_Go,
  InventoryLocation.Main_Storage,
];

const skipCatalogMerge = catalogMergeIntegrationSkip();

test('catalog merge integration has a safe CI database URL', { skip: !isCiTestRun() }, () => {
  assert.ok(
    canRunDbIntegrationTests(),
    'CI must set loopback DATABASE_URL with a test/ci/scratch database name',
  );
});

async function totalOnHand(productId: string): Promise<number> {
  const row = await prisma.inventoryTransaction.aggregate({
    where: { productId },
    _sum: { qtyChange: true },
  });
  return Number((row._sum.qtyChange ?? 0).toFixed(4));
}

async function countMergeReferenceRows(referenceIds: string[]): Promise<number> {
  return prisma.inventoryTransaction.count({
    where: {
      OR: referenceIds.flatMap((ref) => [
        { referenceId: ref },
        { referenceId: { startsWith: `${ref}:` } },
      ]),
    },
  });
}

test('mergeCatalogSkusWithLedger moves stock once and stays idempotent', { skip: skipCatalogMerge }, async (t) => {
  await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));

  const stamp = `merge-${Date.now()}`;
  const staffId = `staff-${stamp}`;
  const primary = await prisma.product.create({
    data: {
      name: `Merge Primary ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });
  const source = await prisma.product.create({
    data: {
      name: `Merge Source ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    const ids = [primary.id, source.id];
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: ids } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  });

  await postProductReceipt({
    productId: primary.id,
    quantityUnits: 2,
    unitCostAtTime: 2,
    staffId,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `seed-primary-${stamp}`,
  });
  await postProductReceipt({
    productId: source.id,
    quantityUnits: 5,
    unitCostAtTime: 2,
    staffId,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `seed-source-floor-${stamp}`,
  });
  await postProductReceipt({
    productId: source.id,
    quantityUnits: 3,
    unitCostAtTime: 2,
    staffId,
    toLocation: InventoryLocation.Kitchen_Prep,
    referenceId: `seed-source-prep-${stamp}`,
  });

  const beforeCombined = (await totalOnHand(primary.id)) + (await totalOnHand(source.id));
  assert.equal(beforeCombined, 10);

  const mergeRefs = [
    catalogMergeReferenceId(primary.id, source.id, InventoryLocation.Retail_Floor),
    catalogMergeReferenceId(primary.id, source.id, InventoryLocation.Kitchen_Prep),
  ];

  const first = await mergeCatalogSkusWithLedger({
    primaryId: primary.id,
    mergeProductIds: [source.id],
    staffId,
  });
  assert.equal(first.unitsMoved, 8);
  const afterFirstCombined = (await totalOnHand(primary.id)) + (await totalOnHand(source.id));
  assert.equal(afterFirstCombined, beforeCombined);
  assert.equal(await totalOnHand(source.id), 0);
  assert.equal(await totalOnHand(primary.id), 10);
  assert.equal(await readLocationOnHand(prisma, source.id, InventoryLocation.Retail_Floor), 0);
  assert.equal(await readLocationOnHand(prisma, source.id, InventoryLocation.Kitchen_Prep), 0);
  assert.equal(await readLocationOnHand(prisma, primary.id, InventoryLocation.Retail_Floor), 7);
  assert.equal(await readLocationOnHand(prisma, primary.id, InventoryLocation.Kitchen_Prep), 3);

  const rowsAfterFirst = await countMergeReferenceRows(mergeRefs);

  const second = await mergeCatalogSkusWithLedger({
    primaryId: primary.id,
    mergeProductIds: [source.id],
    staffId,
  });
  assert.equal(second.unitsMoved, 0);
  assert.equal(await countMergeReferenceRows(mergeRefs), rowsAfterFirst);

  for (const location of MERGE_LOCATIONS) {
    assert.ok((await readLocationOnHand(prisma, source.id, location)) >= -0.0001);
    assert.ok((await readLocationOnHand(prisma, primary.id, location)) >= -0.0001);
  }
});

test('concurrent mergeCatalogSkusWithLedger cannot double-move stock', { skip: skipCatalogMerge }, async (t) => {
  await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));

  const stamp = `merge-race-${Date.now()}`;
  const staffId = `staff-${stamp}`;
  const primary = await prisma.product.create({
    data: {
      name: `Race Primary ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });
  const source = await prisma.product.create({
    data: {
      name: `Race Source ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
    },
  });

  t.after(async () => {
    const ids = [primary.id, source.id];
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: ids } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  });

  await postProductReceipt({
    productId: source.id,
    quantityUnits: 4,
    unitCostAtTime: 2,
    staffId,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `race-source-${stamp}`,
  });

  const beforeCombined = (await totalOnHand(primary.id)) + (await totalOnHand(source.id));

  const payload = { primaryId: primary.id, mergeProductIds: [source.id], staffId };
  const [a, b] = await Promise.all([mergeCatalogSkusWithLedger(payload), mergeCatalogSkusWithLedger(payload)]);

  assert.equal(a.unitsMoved + b.unitsMoved, 4);
  assert.equal(await totalOnHand(source.id), 0);
  assert.equal(await totalOnHand(primary.id), beforeCombined);
  assert.ok((await readLocationOnHand(prisma, source.id, InventoryLocation.Retail_Floor)) >= -0.0001);
});

test('mergeCatalogSkusWithLedger keeps first-source metadata when primary fields are empty', { skip: skipCatalogMerge }, async (t) => {
  await connectIntegrationDbOrSkip(() => prisma.$connect(), t.skip.bind(t));

  const stamp = `merge-meta-${Date.now()}`;
  const staffId = `staff-${stamp}`;
  const primary = await prisma.product.create({
    data: {
      name: `Meta Primary ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
      barcode: null,
      pluCode: null,
      supplier: null,
    },
  });
  const sourceA = await prisma.product.create({
    data: {
      name: `Meta Source A ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
      barcode: '111',
      pluCode: 'PLU-A',
      supplier: 'Supplier A',
    },
  });
  const sourceB = await prisma.product.create({
    data: {
      name: `Meta Source B ${stamp}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 3,
      shelfLifeDays: 7,
      barcode: '222',
      pluCode: 'PLU-B',
      supplier: 'Supplier B',
    },
  });

  t.after(async () => {
    const ids = [primary.id, sourceA.id, sourceB.id];
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: ids } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
  });

  await postProductReceipt({
    productId: sourceA.id,
    quantityUnits: 2,
    unitCostAtTime: 2,
    staffId,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `meta-a-${stamp}`,
  });
  await postProductReceipt({
    productId: sourceB.id,
    quantityUnits: 3,
    unitCostAtTime: 2,
    staffId,
    toLocation: InventoryLocation.Retail_Floor,
    referenceId: `meta-b-${stamp}`,
  });

  const result = await mergeCatalogSkusWithLedger({
    primaryId: primary.id,
    mergeProductIds: [sourceA.id, sourceB.id],
    staffId,
  });
  assert.equal(result.unitsMoved, 5);

  const kept = await prisma.product.findUniqueOrThrow({
    where: { id: primary.id },
    select: { barcode: true, pluCode: true, supplier: true },
  });
  assert.equal(kept.barcode, '111');
  assert.equal(kept.pluCode, 'PLU-A');
  assert.equal(kept.supplier, 'Supplier A');

  const mergeRefs = [
    catalogMergeReferenceId(primary.id, sourceA.id, InventoryLocation.Retail_Floor),
    catalogMergeReferenceId(primary.id, sourceB.id, InventoryLocation.Retail_Floor),
  ];
  assert.equal(await countMergeReferenceRows([mergeRefs[0]]), 2);
  assert.equal(await countMergeReferenceRows([mergeRefs[1]]), 2);
  assert.equal(await totalOnHand(primary.id), 5);
});