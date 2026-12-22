import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  Department,
  InventoryLocation,
  PosConnectionStatus,
  PosProvider,
  SupplierActivitySource,
  SupplierActivityType,
  TransactionType,
  UnitType,
} from '@prisma/client';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';
import { prisma } from '@/lib/domains/inventory/ledger';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import {
  mergeCatalogProducts,
  mergeCatalogSkusWithLedger,
  MergeProductsError,
} from '@/lib/domains/catalog/mergeProducts';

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

async function createPair(stamp: string, unitType: UnitType = UnitType.UNIT) {
  const target = await prisma.product.create({
    data: {
      name: `Merge tgt ${stamp}`,
      department: Department.PRODUCE,
      unitType,
      catalogActive: true,
    },
    select: { id: true },
  });
  const source = await prisma.product.create({
    data: {
      name: `Merge src ${stamp}`,
      department: Department.PRODUCE,
      unitType,
      catalogActive: true,
    },
    select: { id: true },
  });
  return { targetId: target.id, sourceId: source.id };
}

async function seedSourceWithStock(sourceId: string): Promise<void> {
  const receiveRef = `MERGE-INT-${Date.now()}`;
  await prisma.$transaction(async (tx) => {
    await createLotOnReceive(tx, {
      productId: sourceId,
      location: 'Retail_Floor',
      qty: 2,
      unitCostAtTime: 1,
      receiveReferenceId: receiveRef,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: sourceId,
        staffId: 'merge-int-test',
        qtyChange: 2,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 1,
        referenceId: receiveRef,
      },
    });
  });
}

async function deleteProducts(ids: string[]) {
  if (ids.length === 0) return;
  await prisma.supplierActivity.deleteMany({ where: { productId: { in: ids } } });
  await prisma.posItemMatch.deleteMany({ where: { productId: { in: ids } } });
  await prisma.supplierProductMatch.deleteMany({ where: { productId: { in: ids } } });
  await prisma.bundleItem.deleteMany({ where: { productId: { in: ids } } });
  await prisma.recipeBOM.deleteMany({
    where: { ingredientProductId: { in: ids } },
  });
  await prisma.inventoryLot.deleteMany({ where: { productId: { in: ids } } });
  await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: ids } } });
  await prisma.product.deleteMany({ where: { id: { in: ids } } });
}

describe('mergeCatalogProducts integration', { skip: !hasDb }, () => {
  const stamp = `merge-int-${Date.now()}`;

  test('rejects mismatched base units', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const pair = await createPair(`${stamp}-units`, UnitType.UNIT);
    const weight = await prisma.product.create({
      data: {
        name: `Merge kg ${stamp}`,
        department: Department.PRODUCE,
        unitType: UnitType.KG,
        catalogActive: true,
      },
      select: { id: true },
    });
    await assert.rejects(
      () =>
        mergeCatalogProducts(prisma, {
          sourceProductId: pair.sourceId,
          targetProductId: weight.id,
          actorRole: 'ADMIN',
        }),
      (error: unknown) =>
        error instanceof MergeProductsError &&
        error.message.includes('different units')
    );
    await deleteProducts([pair.targetId, pair.sourceId, weight.id]);
  });

  test('rejects inactive or already-merged targets', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const active = await createPair(`${stamp}-inactive`);
    await prisma.product.update({
      where: { id: active.targetId },
      data: { catalogActive: false },
    });
    await assert.rejects(
      () =>
        mergeCatalogProducts(prisma, {
          sourceProductId: active.sourceId,
          targetProductId: active.targetId,
          actorRole: 'ADMIN',
        }),
      (error: unknown) =>
        error instanceof MergeProductsError && error.message.includes('inactive')
    );

    const mergedAway = await createPair(`${stamp}-merged-tgt`);
    const keeper = await prisma.product.create({
      data: {
        name: `Keeper ${stamp}`,
        department: Department.PRODUCE,
        unitType: UnitType.UNIT,
        catalogActive: true,
      },
      select: { id: true },
    });
    await prisma.product.update({
      where: { id: mergedAway.targetId },
      data: { mergedIntoId: keeper.id, catalogActive: false },
    });
    await assert.rejects(
      () =>
        mergeCatalogProducts(prisma, {
          sourceProductId: mergedAway.sourceId,
          targetProductId: mergedAway.targetId,
          actorRole: 'ADMIN',
        }),
      (error: unknown) =>
        error instanceof MergeProductsError && error.message.includes('already merged')
    );
    await deleteProducts([
      active.targetId,
      active.sourceId,
      mergedAway.targetId,
      mergedAway.sourceId,
      keeper.id,
    ]);
  });

  test('unique collisions keep the target row and drop the source link', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const pair = await createPair(`${stamp}-collision`);
    const targetId = pair.targetId;
    const sourceId = pair.sourceId;
    const cleanupIds: string[] = [targetId, sourceId];

    const bundle = await prisma.bundle.create({
      data: {
        name: `B ${stamp}`,
        bundleSku: `BDL-MRG-${stamp}`,
        bundlePrice: 5,
        items: {
          create: [
            { productId: sourceId, quantity: 1 },
            { productId: targetId, quantity: 2 },
          ],
        },
      },
    });

    const supplier = await prisma.supplier.create({
      data: { name: `Sup ${stamp}` },
    });
    const sourceMatchKey = `alias-src-${stamp}`;
    const targetMatchKey = `alias-tgt-${stamp}`;
    await prisma.supplierProductMatch.createMany({
      data: [
        {
          supplierId: supplier.id,
          matchType: 'name',
          matchKey: sourceMatchKey,
          printedValue: 'Tomato src',
          productId: sourceId,
          createdById: 'test',
          updatedById: 'test',
        },
        {
          supplierId: supplier.id,
          matchType: 'name',
          matchKey: targetMatchKey,
          printedValue: 'Tomato tgt',
          productId: targetId,
          createdById: 'test',
          updatedById: 'test',
        },
      ],
    });

    const store = await prisma.store.create({
      data: { slug: `mg-${stamp}`, name: 'Merge store' },
    });
    const connection = await prisma.posConnection.create({
      data: {
        storeId: store.id,
        provider: PosProvider.SQUARE,
        status: PosConnectionStatus.CONNECTED,
      },
    });
    await prisma.posItemMatch.create({
      data: {
        connectionId: connection.id,
        externalItemId: `ext-${stamp}`,
        externalName: 'POS tomato',
        productId: sourceId,
      },
    });

    const output = await prisma.product.create({
      data: {
        name: `Out ${stamp}`,
        department: Department.PRODUCE,
        unitType: UnitType.UNIT,
        isManufactured: true,
        catalogActive: true,
      },
    });
    cleanupIds.push(output.id);
    const recipe = await prisma.recipe.create({
      data: {
        name: `Recipe ${stamp}`,
        outputProductId: output.id,
        yieldPortions: 4,
        targetRetailPrice: 8,
      },
    });
    await prisma.recipeBOM.createMany({
      data: [
        {
          recipeId: recipe.id,
          ingredientProductId: sourceId,
          quantityRequired: 1,
          unit: UnitType.UNIT,
        },
        {
          recipeId: recipe.id,
          ingredientProductId: targetId,
          quantityRequired: 2,
          unit: UnitType.UNIT,
        },
      ],
    });

    const result = await mergeCatalogProducts(prisma, {
      sourceProductId: sourceId,
      targetProductId: targetId,
      actorRole: 'ADMIN',
    });
    assert.ok(result.droppedLinks >= 2);

    const bundleItems = await prisma.bundleItem.findMany({ where: { bundleId: bundle.id } });
    assert.equal(bundleItems.length, 1);
    assert.equal(bundleItems[0]?.productId, targetId);

    const supplierLinks = await prisma.supplierProductMatch.findMany({
      where: { supplierId: supplier.id, productId: targetId },
    });
    assert.equal(supplierLinks.length, 2);

    const boms = await prisma.recipeBOM.findMany({ where: { recipeId: recipe.id } });
    assert.equal(boms.length, 1);
    assert.equal(boms[0]?.ingredientProductId, targetId);

    const posMatch = await prisma.posItemMatch.findFirst({
      where: { connectionId: connection.id, externalItemId: `ext-${stamp}` },
    });
    assert.equal(posMatch?.productId, targetId);

    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.supplierProductMatch.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.store.delete({ where: { id: store.id } });
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.delete({ where: { id: recipe.id } });
    await deleteProducts(cleanupIds);
  });

  test('rejects merging the same source twice', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const pair = await createPair(`${stamp}-twice`);
    await mergeCatalogProducts(prisma, {
      sourceProductId: pair.sourceId,
      targetProductId: pair.targetId,
      actorRole: 'ADMIN',
    });
    await assert.rejects(
      () =>
        mergeCatalogProducts(prisma, {
          sourceProductId: pair.sourceId,
          targetProductId: pair.targetId,
          actorRole: 'ADMIN',
        }),
      (error: unknown) => error instanceof MergeProductsError
    );
    await deleteProducts([pair.targetId, pair.sourceId]);
  });

  test('rolls back when finalize hook throws', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const barcode = `2${String(Date.now()).slice(-10)}`;
    const pair = await createPair(`${stamp}-rollback`);
    await prisma.product.update({
      where: { id: pair.sourceId },
      data: { barcode, name: `Merge src ${stamp}` },
    });
    await seedSourceWithStock(pair.sourceId);
    const lotCountBefore = await prisma.inventoryLot.count({ where: { productId: pair.sourceId } });
    assert.ok(lotCountBefore >= 1);

    await assert.rejects(
      () =>
        mergeCatalogProducts(
          prisma,
          {
            sourceProductId: pair.sourceId,
            targetProductId: pair.targetId,
            actorRole: 'ADMIN',
          },
          {
            onBeforeFinalize: async () => {
              throw new MergeProductsError('Catalog merge was aborted.');
            },
          }
        ),
      (error: unknown) => error instanceof MergeProductsError
    );

    const lotsOnSource = await prisma.inventoryLot.count({ where: { productId: pair.sourceId } });
    const lotsOnTarget = await prisma.inventoryLot.count({ where: { productId: pair.targetId } });
    assert.equal(lotsOnSource, lotCountBefore);
    assert.equal(lotsOnTarget, 0);
    const source = await prisma.product.findUnique({
      where: { id: pair.sourceId },
      select: { barcode: true, catalogActive: true, mergedIntoId: true },
    });
    assert.equal(source?.barcode, barcode);
    assert.equal(source?.catalogActive, true);
    assert.equal(source?.mergedIntoId, null);

    await deleteProducts([pair.targetId, pair.sourceId]);
  });

  test('dedupes colliding AUTO PRICE_CHANGE supplier activities from the same invoice', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const pair = await createPair(`${stamp}-supplier-act`);
    const supplier = await prisma.supplier.create({ data: { name: `Sup act ${stamp}` } });
    const vendorInvoice = await prisma.vendorInvoice.create({
      data: {
        vendorName: `Vendor ${stamp}`,
        supplierId: supplier.id,
        invoiceDate: new Date(),
        totalAmount: 10,
        departmentBreakdown: {},
      },
    });
  await prisma.supplierActivity.createMany({
      data: [
        {
          supplierId: supplier.id,
          productId: pair.sourceId,
          vendorInvoiceId: vendorInvoice.id,
          type: SupplierActivityType.PRICE_CHANGE,
          source: SupplierActivitySource.AUTO,
          note: null,
        },
        {
          supplierId: supplier.id,
          productId: pair.targetId,
          vendorInvoiceId: vendorInvoice.id,
          type: SupplierActivityType.PRICE_CHANGE,
          source: SupplierActivitySource.AUTO,
          note: null,
        },
      ],
    });

    const result = await mergeCatalogProducts(prisma, {
      sourceProductId: pair.sourceId,
      targetProductId: pair.targetId,
      actorRole: 'ADMIN',
    });
    assert.ok(result.droppedLinks >= 1);
    const rows = await prisma.supplierActivity.findMany({
      where: {
        supplierId: supplier.id,
        vendorInvoiceId: vendorInvoice.id,
        type: SupplierActivityType.PRICE_CHANGE,
        source: SupplierActivitySource.AUTO,
        note: null,
      },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.productId, pair.targetId);
    const source = await prisma.product.findUnique({
      where: { id: pair.sourceId },
      select: { mergedIntoId: true },
    });
    assert.equal(source?.mergedIntoId, pair.targetId);

    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.vendorInvoice.delete({ where: { id: vendorInvoice.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
    await deleteProducts([pair.targetId, pair.sourceId]);
  });

  test('mergeCatalogSkusWithLedger survives duplicate AUTO price-change rows', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const pair = await createPair(`${stamp}-ledger-act`);
    const supplier = await prisma.supplier.create({ data: { name: `Sup ledger ${stamp}` } });
    const vendorInvoice = await prisma.vendorInvoice.create({
      data: {
        vendorName: `Vendor ledger ${stamp}`,
        supplierId: supplier.id,
        invoiceDate: new Date(),
        totalAmount: 12,
        departmentBreakdown: {},
      },
    });
    await prisma.supplierActivity.createMany({
      data: [
        {
          supplierId: supplier.id,
          productId: pair.sourceId,
          vendorInvoiceId: vendorInvoice.id,
          type: SupplierActivityType.PRICE_CHANGE,
          source: SupplierActivitySource.AUTO,
          note: null,
        },
        {
          supplierId: supplier.id,
          productId: pair.targetId,
          vendorInvoiceId: vendorInvoice.id,
          type: SupplierActivityType.PRICE_CHANGE,
          source: SupplierActivitySource.AUTO,
          note: null,
        },
      ],
    });

    await mergeCatalogSkusWithLedger({
      primaryId: pair.targetId,
      mergeProductIds: [pair.sourceId],
      staffId: 'merge-int-test',
    });

    const rows = await prisma.supplierActivity.findMany({
      where: {
        supplierId: supplier.id,
        vendorInvoiceId: vendorInvoice.id,
        type: SupplierActivityType.PRICE_CHANGE,
        source: SupplierActivitySource.AUTO,
        note: null,
      },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.productId, pair.targetId);

    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.vendorInvoice.delete({ where: { id: vendorInvoice.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
    await deleteProducts([pair.targetId, pair.sourceId]);
  });

  test('moves non-colliding supplier activities without deleting MANUAL rows', async (t) => {
    if (!(await connectOrSkip(t))) return;
    const pair = await createPair(`${stamp}-supplier-move`);
    const supplier = await prisma.supplier.create({ data: { name: `Sup move ${stamp}` } });
    const sourceOnlyInvoice = await prisma.vendorInvoice.create({
      data: {
        vendorName: `Vendor src ${stamp}`,
        supplierId: supplier.id,
        invoiceDate: new Date(),
        totalAmount: 5,
        departmentBreakdown: {},
      },
    });
    const manualRow = await prisma.supplierActivity.create({
      data: {
        supplierId: supplier.id,
        productId: pair.sourceId,
        type: SupplierActivityType.PRICE_CHANGE,
        source: SupplierActivitySource.MANUAL,
        note: 'cleric note',
      },
    });
    const autoRow = await prisma.supplierActivity.create({
      data: {
        supplierId: supplier.id,
        productId: pair.sourceId,
        vendorInvoiceId: sourceOnlyInvoice.id,
        type: SupplierActivityType.PRICE_CHANGE,
        source: SupplierActivitySource.AUTO,
        note: null,
      },
    });

    await mergeCatalogProducts(prisma, {
      sourceProductId: pair.sourceId,
      targetProductId: pair.targetId,
      actorRole: 'ADMIN',
    });

    const movedManual = await prisma.supplierActivity.findUnique({ where: { id: manualRow.id } });
    const movedAuto = await prisma.supplierActivity.findUnique({ where: { id: autoRow.id } });
    assert.equal(movedManual?.productId, pair.targetId);
    assert.equal(movedAuto?.productId, pair.targetId);

    await prisma.supplierActivity.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.vendorInvoice.delete({ where: { id: sourceOnlyInvoice.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
    await deleteProducts([pair.targetId, pair.sourceId]);
  });
});