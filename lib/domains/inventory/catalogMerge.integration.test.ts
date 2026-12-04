import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { parseDatabaseUrl } from '@/scripts/pilotResetGuard';
import {
  catalogMergeReferenceId,
  mergeCatalogProducts,
} from '@/lib/domains/inventory/catalogMerge';
import { prisma } from '@/lib/domains/inventory/ledger';
import { readLocationOnHand } from '@/lib/domains/inventory/lots';
import { postProductReceipt } from '@/lib/domains/inventory/stock';

const CI_DB_TOKEN = /(^|[_-])ci($|[_-])/;
const MERGE_LOCATIONS: InventoryLocation[] = [
  InventoryLocation.Retail_Floor,
  InventoryLocation.Kitchen_Prep,
  InventoryLocation.Deli_Grab_N_Go,
  InventoryLocation.Main_Storage,
];

function hasCatalogMergeTestDb(): boolean {
  if (process.env.FRESHLOOP_DB_TESTS === '0') return false;
  const parsed = parseDatabaseUrl(process.env.DATABASE_URL);
  if (!parsed) return false;
  const db = parsed.database.toLowerCase();
  const h = parsed.host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (db.includes('test') || CI_DB_TOKEN.test(db) || db.includes('pilot') || db.includes('scratch')) {
    return true;
  }
  return false;
}

async function totalOnHand(productId: string): Promise<number> {
  const row = await prisma.inventoryTransaction.aggregate({
    where: { productId },
    _sum: { qtyChange: true },
  });
  return Number((row._sum.qtyChange ?? 0).toFixed(4));
}

async function countMergeReferenceRows(referenceIds: string[]): Promise<number> {
  return prisma.inventoryTransaction.count({
    where: { referenceId: { in: referenceIds } },
  });
}

test('mergeCatalogProducts moves stock once and stays idempotent', { skip: !hasCatalogMergeTestDb() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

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

  const first = await mergeCatalogProducts({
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

  const second = await mergeCatalogProducts({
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

test('concurrent mergeCatalogProducts cannot double-move stock', { skip: !hasCatalogMergeTestDb() }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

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
  const [a, b] = await Promise.all([mergeCatalogProducts(payload), mergeCatalogProducts(payload)]);

  assert.equal(a.unitsMoved + b.unitsMoved, 4);
  assert.equal(await totalOnHand(source.id), 0);
  assert.equal(await totalOnHand(primary.id), beforeCombined);
  assert.ok((await readLocationOnHand(prisma, source.id, InventoryLocation.Retail_Floor)) >= -0.0001);
});