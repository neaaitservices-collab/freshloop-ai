import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Department, UnitType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { mergeCatalogProducts, MergeProductsError } from '@/lib/domains/catalog/mergeProducts';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';

const hasDb = canRunDbIntegrationTests();

describe('mergeCatalogProducts', { skip: !hasDb }, () => {
  let targetId = '';
  let sourceId = '';

  before(async () => {
    const target = await prisma.product.create({
      data: {
        name: `Merge target ${Date.now()}`,
        department: Department.PRODUCE,
        unitType: UnitType.UNIT,
        catalogActive: true,
      },
      select: { id: true },
    });
    const source = await prisma.product.create({
      data: {
        name: `Merge source ${Date.now()}`,
        department: Department.PRODUCE,
        unitType: UnitType.UNIT,
        catalogActive: true,
        barcode: `2${String(Date.now()).slice(-10)}`,
      },
      select: { id: true },
    });
    targetId = target.id;
    sourceId = source.id;

    await prisma.$transaction(async (tx) => {
      await createLotOnReceive(tx, {
        productId: sourceId,
        location: 'Retail_Floor',
        qty: 4,
        unitCostAtTime: 1,
        receiveReferenceId: `MERGE-TST-${Date.now()}`,
      });
    });
  });

  after(async () => {
    if (targetId) await prisma.product.deleteMany({ where: { id: { in: [targetId, sourceId] } } });
  });

  test('rejects merging into self', async () => {
    await assert.rejects(
      () =>
        mergeCatalogProducts(prisma, {
          sourceProductId: sourceId,
          targetProductId: sourceId,
          actorRole: 'ADMIN',
        }),
      MergeProductsError
    );
  });

  test('combines stock onto target and copies barcode', async () => {
    const result = await mergeCatalogProducts(prisma, {
      sourceProductId: sourceId,
      targetProductId: targetId,
      actorRole: 'STORE_MANAGER',
    });
    assert.ok((result.moved.inventory_lots ?? 0) >= 1);
    const onHand = await getCurrentStock(targetId, 'Retail_Floor');
    assert.ok(onHand >= 4);
    const target = await prisma.product.findUnique({
      where: { id: targetId },
      select: { barcode: true },
    });
    assert.ok(target?.barcode);
    const source = await prisma.product.findUnique({
      where: { id: sourceId },
      select: { mergedIntoId: true, catalogActive: true },
    });
    assert.equal(source?.mergedIntoId, targetId);
    assert.equal(source?.catalogActive, false);
  });
});