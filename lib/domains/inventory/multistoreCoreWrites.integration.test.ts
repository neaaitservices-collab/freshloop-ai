import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { executeBundleSale, InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { postCountGainPair } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import {
  confirmCsvSales,
  loadCsvColumnMapping,
  saveCsvColumnMapping,
} from '@/lib/domains/inventory/csvSalesImport';
import { recordProductSale } from '@/lib/domains/inventory/recordSale';
import {
  executeManufacturingBatch,
  manufacturingBatchReferenceId,
} from '@/lib/domains/manufacturing/executeBatch';
import { manufacturingPayloadHash } from '@/lib/domains/manufacturing/manufacturingPayloadHash';
import {
  confirmProductionBatch,
  ProductionBatchStateError,
  startProductionBatch,
  voidProductionBatch,
} from '@/lib/domains/manufacturing/productionBatchLifecycle';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import { ReceivingDeliveryConflict } from '@/lib/domains/receiving/deliveryIdentity';
import { receivingDeliveryPayloadHash } from '@/lib/domains/receiving/deliveryIdentityHash';
import {
  moveProductionToFloor,
  moveRetailStock,
  postProductReceipt,
  postReceipt,
  setInventoryLotExpiration,
  setStockCases,
} from '@/lib/domains/inventory/stock';
import { csvColumnMappingSchema } from '@/lib/security/schemas/csvSalesImport';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

function receiveLine(
  productId: string,
  overrides: Partial<ReceivingLogPostInput> = {}
): ReceivingLogPostInput {
  return {
    itemName: 'MS RECEIVE LINE',
    productId,
    casesReceived: 1,
    caseCost: 12,
    packSize: 12,
    splitFactor: 1,
    retailUnit: 'units',
    marginMode: '40',
    currentRetailPrice: 0,
    department: 'PRODUCE',
    externalLogId: randomUUID(),
    ...overrides,
  };
}

async function seedFloorPair(
  tag: string,
  productId: string,
  staffId: string,
  storeId: string,
  qty: number
) {
  const ref = `${tag}-recv-${storeId.slice(0, 8)}`;
  const recv = await prisma.inventoryTransaction.create({
    data: {
      productId,
      staffId,
      qtyChange: qty,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 5,
      referenceId: ref,
      storeId,
    },
  });
  const lot = await prisma.inventoryLot.create({
    data: {
      productId,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: qty,
      unitCostAtTime: 5,
      receiveReferenceId: `${ref}-lot`,
      receiveTransactionId: recv.id,
      storeId,
    },
  });
  return { recv, lot };
}

async function cleanupTag(
  tag: string,
  extra: {
    storeIds?: string[];
    productIds?: string[];
    recipeIds?: string[];
    manufacturingOpIds?: string[];
    receivingDeliveryIds?: string[];
  } = {}
) {
  await prisma.inventoryLot.deleteMany({
    where: {
      OR: [
        { receiveReferenceId: { startsWith: tag } },
        ...(extra.productIds?.length ? [{ productId: { in: extra.productIds } }] : []),
      ],
    },
  });
  await prisma.inventoryTransaction.deleteMany({
    where: {
      OR: [
        { referenceId: { startsWith: tag } },
        ...(extra.productIds?.length ? [{ productId: { in: extra.productIds } }] : []),
      ],
    },
  });
  await prisma.receivingDelivery.deleteMany({
    where: {
      OR: [
        { id: { startsWith: tag } },
        ...(extra.receivingDeliveryIds?.length ? [{ id: { in: extra.receivingDeliveryIds } }] : []),
      ],
    },
  });
  await prisma.manufacturingOperation.deleteMany({
    where: {
      OR: [
        { id: { startsWith: tag } },
        ...(extra.manufacturingOpIds?.length ? [{ id: { in: extra.manufacturingOpIds } }] : []),
      ],
    },
  });
  await prisma.bundleItem.deleteMany({ where: { bundle: { bundleSku: { startsWith: tag } } } });
  await prisma.bundle.deleteMany({ where: { bundleSku: { startsWith: tag } } });
  await prisma.pOSMapping.deleteMany({ where: { posSystem: { contains: tag } } });
  if (extra.recipeIds?.length) {
    await prisma.recipe.deleteMany({ where: { id: { in: extra.recipeIds } } });
  }
  if (extra.productIds?.length) {
    await prisma.product.deleteMany({ where: { id: { in: extra.productIds } } });
  }
  if (extra.storeIds?.length) {
    await prisma.store.deleteMany({ where: { id: { in: extra.storeIds } } });
  }
}

test('multi-store core writes isolate stock by store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `ms-writes-${Date.now()}`;
  const extraStoreIds: string[] = [];
  const extraProductIds: string[] = [];
  const extraRecipeIds: string[] = [];
  const extraMfgOpIds: string[] = [];
  const extraReceivingDeliveryIds: string[] = [];

  const cleanupOpts = () => ({
    storeIds: extraStoreIds,
    productIds: extraProductIds,
    recipeIds: extraRecipeIds,
    manufacturingOpIds: extraMfgOpIds,
    receivingDeliveryIds: extraReceivingDeliveryIds,
  });

  t.after(async () => {
    await cleanupTag(tag, cleanupOpts());
  });

  try {
    let stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (stores.length < 2) {
      const created = await prisma.store.create({
        data: { slug: `${tag}-b`, name: `MS temp B ${tag}` },
      });
      extraStoreIds.push(created.id);
      stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    }
    assert.ok(stores.length >= 2, 'expected two stores');

    const storeA = stores[0]!;
    const storeB = stores[1]!;
    const staff = await prisma.user.findFirst({ select: { id: true } });
    assert.ok(staff, 'staff row required');

    const shelfProduct = await prisma.product.create({
      data: {
        name: `MS shelf ${tag}`,
        department: 'PRODUCE',
        casePackSize: 12,
        receivePackSize: 12,
        splitFactor: 1,
        standardCost: 2,
        retailPrice: 4,
        shelfLifeDays: 7,
        catalogActive: true,
      },
    });
    extraProductIds.push(shelfProduct.id);

    const { lot: lotBOnly } = await seedFloorPair(tag, shelfProduct.id, staff.id, storeB.id, 24);
    await setStockCases(shelfProduct.id, 1, staff.id, 'mgr');
    const lotBAfterOverride = await prisma.inventoryLot.findUnique({
      where: { id: lotBOnly.id },
      select: { qtyRemaining: true },
    });
    assert.equal(lotBAfterOverride?.qtyRemaining, 24);
    const floorAAfterOverride = await prisma.inventoryTransaction.aggregate({
      where: {
        productId: shelfProduct.id,
        storeId: storeA.id,
        OR: [
          { toLocation: InventoryLocation.Retail_Floor, qtyChange: { gt: 0 } },
          { fromLocation: InventoryLocation.Retail_Floor, qtyChange: { lt: 0 } },
        ],
      },
      _sum: { qtyChange: true },
    });
    assert.ok(Number(floorAAfterOverride._sum.qtyChange ?? 0) >= 11.9);

    await seedFloorPair(tag, shelfProduct.id, staff.id, storeA.id, 12);
    const lotBBeforeShrink = await prisma.inventoryLot.findUnique({
      where: { id: lotBOnly.id },
      select: { qtyRemaining: true },
    });
    await setStockCases(shelfProduct.id, 0, staff.id, 'mgr');
    const lotBAfterShrink = await prisma.inventoryLot.findUnique({
      where: { id: lotBOnly.id },
      select: { qtyRemaining: true },
    });
    assert.equal(lotBAfterShrink?.qtyRemaining, lotBBeforeShrink?.qtyRemaining);

    const saleProduct = await prisma.product.create({
      data: {
        name: `MS sale ${tag}`,
        department: 'PRODUCE',
        standardCost: 2,
        retailPrice: 4,
        catalogActive: true,
        isManufactured: false,
      },
    });
    extraProductIds.push(saleProduct.id);

    const { lot: lotA } = await seedFloorPair(tag, saleProduct.id, staff.id, storeA.id, 20);
    const { lot: lotB } = await seedFloorPair(tag, saleProduct.id, staff.id, storeB.id, 3);

    await recordProductSale({
      productId: saleProduct.id,
      quantity: 2,
      staffId: staff.id,
      location: 'floor',
      storeId: storeB.id,
      referenceId: `${tag}-sale-b`,
    });
    assert.equal(
      (await prisma.inventoryLot.findUnique({ where: { id: lotA.id }, select: { qtyRemaining: true } }))
        ?.qtyRemaining,
      20
    );
    assert.equal(
      (await prisma.inventoryLot.findUnique({ where: { id: lotB.id }, select: { qtyRemaining: true } }))
        ?.qtyRemaining,
      1
    );
    await assert.rejects(
      () =>
        recordProductSale({
          productId: saleProduct.id,
          quantity: 5,
          staffId: staff.id,
          location: 'floor',
          storeId: storeB.id,
          referenceId: `${tag}-sale-fail`,
        }),
      /Insufficient stock/
    );

    const bundle = await prisma.bundle.create({
      data: {
        name: `MS bundle ${tag}`,
        bundleSku: `${tag}-bundle`,
        bundlePrice: 10,
        isActive: true,
        items: { create: [{ productId: saleProduct.id, quantity: 1 }] },
      },
    });
    await seedFloorPair(tag, saleProduct.id, staff.id, storeB.id, 2);
    await executeBundleSale(bundle.bundleSku, `${tag}-bundle-sale`, {
      staffId: staff.id,
      storeId: storeB.id,
    });
    assert.equal(
      (await prisma.inventoryLot.findUnique({ where: { id: lotA.id }, select: { qtyRemaining: true } }))
        ?.qtyRemaining,
      20
    );

    const moveProduct = await prisma.product.create({
      data: {
        name: `MS move ${tag}`,
        department: 'PRODUCE',
        standardCost: 2,
        retailPrice: 4,
        catalogActive: true,
        isManufactured: false,
      },
    });
    extraProductIds.push(moveProduct.id);
    await seedFloorPair(tag, moveProduct.id, staff.id, storeB.id, 10);
    await seedFloorPair(tag, moveProduct.id, staff.id, storeA.id, 2);

    const rescued = await moveRetailStock(moveProduct.id, 'rescue', staff.id, 1);
    assert.ok(rescued.units > 0);
    assert.equal(
      (
        await prisma.inventoryLot.findFirst({
          where: { productId: moveProduct.id, storeId: storeB.id, location: InventoryLocation.Retail_Floor },
          orderBy: { receivedAt: 'asc' },
          select: { qtyRemaining: true },
        })
      )?.qtyRemaining,
      10
    );

    await assert.rejects(
      () => moveRetailStock(moveProduct.id, 'rescue', staff.id, 99),
      (error) => error instanceof InventoryLedgerError && error.code === 'QTY_OVER_ON_HAND'
    );

    const deliProduct = await prisma.product.create({
      data: {
        name: `MS deli ${tag}`,
        department: 'DELI_KITCHEN',
        standardCost: 2,
        retailPrice: 6,
        catalogActive: true,
        isManufactured: true,
      },
    });
    extraProductIds.push(deliProduct.id);
    const deliB = await prisma.inventoryLot.create({
      data: {
        productId: deliProduct.id,
        location: InventoryLocation.Deli_Grab_N_Go,
        qtyRemaining: 8,
        unitCostAtTime: 2,
        receiveReferenceId: `${tag}-deli-b`,
        storeId: storeB.id,
      },
    });
    await prisma.inventoryLot.create({
      data: {
        productId: deliProduct.id,
        location: InventoryLocation.Deli_Grab_N_Go,
        qtyRemaining: 6,
        unitCostAtTime: 2,
        receiveReferenceId: `${tag}-deli-a`,
        storeId: storeA.id,
      },
    });
    await prisma.inventoryTransaction.createMany({
      data: [
        {
          productId: deliProduct.id,
          staffId: staff.id,
          qtyChange: 8,
          transactionType: TransactionType.Receive,
          fromLocation: InventoryLocation.Kitchen_Prep,
          toLocation: InventoryLocation.Deli_Grab_N_Go,
          unitCostAtTime: 2,
          referenceId: `${tag}-deli-recv-b`,
          storeId: storeB.id,
        },
        {
          productId: deliProduct.id,
          staffId: staff.id,
          qtyChange: 6,
          transactionType: TransactionType.Receive,
          fromLocation: InventoryLocation.Kitchen_Prep,
          toLocation: InventoryLocation.Deli_Grab_N_Go,
          unitCostAtTime: 2,
          referenceId: `${tag}-deli-recv-a`,
          storeId: storeA.id,
        },
      ],
    });

    await moveProductionToFloor(deliProduct.id, staff.id, 2);
    assert.equal(
      (await prisma.inventoryLot.findUnique({ where: { id: deliB.id }, select: { qtyRemaining: true } }))
        ?.qtyRemaining,
      8
    );

    const fifoIngredient = await prisma.product.create({
      data: {
        name: `MS fifo in ${tag}`,
        department: 'PRODUCE',
        standardCost: 2,
        retailPrice: 4,
        unitType: 'UNIT',
        shelfLifeDays: 5,
      },
    });
    const fifoOutput = await prisma.product.create({
      data: {
        name: `MS fifo out ${tag}`,
        department: 'DELI_KITCHEN',
        standardCost: 1,
        retailPrice: 10,
        unitType: 'UNIT',
        shelfLifeDays: 3,
        isManufactured: true,
      },
    });
    const fifoRecipe = await prisma.recipe.create({
      data: {
        name: `MS fifo recipe ${tag}`,
        outputProductId: fifoOutput.id,
        yieldPortions: 2,
        targetRetailPrice: 10,
        laborHours: 0,
        packagingCostPerUnit: 0,
        instructions: '',
        bomLines: {
          create: {
            ingredientProductId: fifoIngredient.id,
            quantityRequired: 2,
            unit: 'UNIT',
            allowVariance: true,
          },
        },
      },
    });
    extraProductIds.push(fifoIngredient.id, fifoOutput.id);
    extraRecipeIds.push(fifoRecipe.id);

    const lotInA = await prisma.inventoryLot.create({
      data: {
        productId: fifoIngredient.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 4,
        unitCostAtTime: 2,
        receiveReferenceId: `${tag}-fifo-a`,
        storeId: storeA.id,
      },
    });
    const lotInB = await prisma.inventoryLot.create({
      data: {
        productId: fifoIngredient.id,
        location: InventoryLocation.Kitchen_Prep,
        qtyRemaining: 4,
        unitCostAtTime: 2,
        receiveReferenceId: `${tag}-fifo-b`,
        storeId: storeB.id,
      },
    });
    await prisma.inventoryTransaction.createMany({
      data: [
        {
          productId: fifoIngredient.id,
          staffId: staff.id,
          qtyChange: 4,
          transactionType: TransactionType.Receive,
          fromLocation: InventoryLocation.External_Vendor,
          toLocation: InventoryLocation.Kitchen_Prep,
          unitCostAtTime: 2,
          referenceId: `${tag}-fifo-recv-a`,
          storeId: storeA.id,
        },
        {
          productId: fifoIngredient.id,
          staffId: staff.id,
          qtyChange: 4,
          transactionType: TransactionType.Receive,
          fromLocation: InventoryLocation.External_Vendor,
          toLocation: InventoryLocation.Kitchen_Prep,
          unitCostAtTime: 2,
          referenceId: `${tag}-fifo-recv-b`,
          storeId: storeB.id,
        },
      ],
    });

    const mfgOpId = randomUUID();
    extraMfgOpIds.push(mfgOpId);
    await startProductionBatch({
      operationId: mfgOpId,
      recipeId: fifoRecipe.id,
      staffId: staff.id,
    });
    await confirmProductionBatch({
      operationId: mfgOpId,
      staffId: staff.id,
      payload: { recipe_id: fifoRecipe.id, batch_output: 2 },
    });
    await executeManufacturingBatch({
      operationId: mfgOpId,
      staffId: staff.id,
      staffRole: 'DELI_CHEF',
      recipeId: fifoRecipe.id,
      batchOutput: 2,
      enforceStockCheck: true,
    });
    const lotInAAfter = await prisma.inventoryLot.findUnique({
      where: { id: lotInA.id },
      select: { qtyRemaining: true },
    });
    assert.ok((lotInAAfter?.qtyRemaining ?? 4) < 4);
    assert.equal(
      (await prisma.inventoryLot.findUnique({ where: { id: lotInB.id }, select: { qtyRemaining: true } }))
        ?.qtyRemaining,
      4
    );
    const mfgRef = manufacturingBatchReferenceId(mfgOpId);
    const outputLot = await prisma.inventoryLot.findFirst({
      where: { productId: fifoOutput.id, receiveReferenceId: mfgRef },
      select: { storeId: true },
    });
    assert.equal(outputLot?.storeId, storeA.id);

    const mfgOpStoreB = randomUUID();
    extraMfgOpIds.push(mfgOpStoreB);
    await prisma.manufacturingOperation.create({
      data: {
        id: mfgOpStoreB,
        storeId: storeB.id,
        payloadHash: manufacturingPayloadHash({
          recipe_id: fifoRecipe.id,
          batch_output: 2,
          ingredient_overrides: undefined,
          enforce_stock_check: true,
        }),
        batchReferenceId: manufacturingBatchReferenceId(mfgOpStoreB),
        status: 'confirmed',
        recipeId: fifoRecipe.id,
        outputProductId: fifoOutput.id,
        staffId: staff.id,
        response: {
          phase: 'confirmed',
          payload: { recipe_id: fifoRecipe.id, batch_output: 2 },
        },
      },
    });
    await assert.rejects(
      () =>
        executeManufacturingBatch({
          operationId: mfgOpStoreB,
          staffId: staff.id,
          staffRole: 'DELI_CHEF',
          recipeId: fifoRecipe.id,
          batchOutput: 2,
          enforceStockCheck: true,
        }),
      (error) =>
        error instanceof ProductionBatchStateError && error.code === 'BATCH_NOT_FOUND'
    );

    const recvNineProduct = await prisma.product.create({
      data: {
        name: `MS recv9 ${tag}`,
        department: 'PRODUCE',
        casePackSize: 12,
        receivePackSize: 12,
        splitFactor: 1,
        standardCost: 2,
        retailPrice: 3,
        shelfLifeDays: 7,
        catalogActive: true,
      },
    });
    extraProductIds.push(recvNineProduct.id);
    await prisma.inventoryTransaction.create({
      data: {
        productId: recvNineProduct.id,
        staffId: staff.id,
        qtyChange: -30,
        transactionType: TransactionType.Adjustment,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Waste_Bin,
        unitCostAtTime: 1,
        referenceId: `${tag}-neg-b-only`,
        storeId: storeB.id,
      },
    });

    const productReceipt = await postProductReceipt({
      productId: recvNineProduct.id,
      quantityUnits: 12,
      unitCostAtTime: 2,
      staffId: staff.id,
      referenceId: `${tag}-prod-rcv`,
    });
    assert.equal(productReceipt.unitsAdded, 12);
    const prodLot = await prisma.inventoryLot.findFirst({
      where: { productId: recvNineProduct.id, receiveReferenceId: `${tag}-prod-rcv` },
      select: { qtyRemaining: true, storeId: true },
    });
    assert.ok(prodLot && prodLot.qtyRemaining >= 11.9);

    const invoiceProduct = await prisma.product.create({
      data: {
        name: `MS inv ${tag}`,
        department: 'PRODUCE',
        casePackSize: 12,
        receivePackSize: 12,
        splitFactor: 1,
        standardCost: 2,
        retailPrice: 3,
        shelfLifeDays: 7,
      },
    });
    extraProductIds.push(invoiceProduct.id);
    await prisma.$transaction((tx) =>
      postInvoiceReceiptBatch(tx, [receiveLine(invoiceProduct.id, { externalLogId: randomUUID() })], {
        staffId: staff.id,
        supplierName: 'MS Supplier',
      })
    );
    const invLot = await prisma.inventoryLot.findFirst({
      where: { productId: invoiceProduct.id },
      orderBy: { receivedAt: 'desc' },
      select: { qtyRemaining: true },
    });
    assert.ok(invLot && invLot.qtyRemaining >= 11.9);

    const gainRef = `${tag}-count-gain`;
    await prisma.$transaction(async (tx) => {
      await postCountGainPair(tx, {
        productId: recvNineProduct.id,
        staffId: staff.id,
        location: InventoryLocation.Retail_Floor,
        qty: 4,
        unitCost: 5,
        referenceId: gainRef,
        countLineId: 'line-1',
        storeId: storeB.id,
      });
    });
    assert.ok(
      await prisma.inventoryTransaction.findFirst({
        where: { referenceId: gainRef, storeId: storeB.id },
        select: { id: true },
      })
    );

    const lotOwnedByB = await prisma.inventoryLot.create({
      data: {
        productId: saleProduct.id,
        location: InventoryLocation.Retail_Floor,
        qtyRemaining: 3,
        unitCostAtTime: 4,
        receiveReferenceId: `${tag}-lot-cross-b`,
        storeId: storeB.id,
      },
    });
    await assert.rejects(
      () =>
        setInventoryLotExpiration({
          lotId: lotOwnedByB.id,
          productId: saleProduct.id,
          expirationDate: new Date().toISOString(),
        }),
      /Lot not found/
    );

    const opOnB = `${tag}-batch-${randomUUID()}`;
    extraMfgOpIds.push(opOnB);
    await prisma.manufacturingOperation.create({
      data: {
        id: opOnB,
        storeId: storeB.id,
        payloadHash: '',
        batchReferenceId: manufacturingBatchReferenceId(opOnB),
        status: 'draft',
        recipeId: fifoRecipe.id,
        outputProductId: fifoOutput.id,
        staffId: staff.id,
        response: { phase: 'draft' },
      },
    });
    await assert.rejects(
      () =>
        confirmProductionBatch({
          operationId: opOnB,
          staffId: staff.id,
          payload: { recipe_id: fifoRecipe.id, batch_output: 2 },
        }),
      (error) =>
        error instanceof ProductionBatchStateError &&
        error.code === 'BATCH_NOT_FOUND'
    );

    const opOnA = randomUUID();
    extraMfgOpIds.push(opOnA);
    await startProductionBatch({ operationId: opOnA, recipeId: fifoRecipe.id, staffId: staff.id });
    const replayStart = await startProductionBatch({
      operationId: opOnA,
      recipeId: fifoRecipe.id,
      staffId: staff.id,
    });
    assert.equal(replayStart.operationId, opOnA);

    await assert.rejects(
      () =>
        startProductionBatch({
          operationId: opOnB,
          recipeId: fifoRecipe.id,
          staffId: staff.id,
        }),
      (error) =>
        error instanceof ProductionBatchStateError && error.code === 'BATCH_NOT_FOUND'
    );

    await confirmProductionBatch({
      operationId: opOnA,
      staffId: staff.id,
      payload: { recipe_id: fifoRecipe.id, batch_output: 2 },
    });
    await executeManufacturingBatch({
      operationId: opOnA,
      staffId: staff.id,
      staffRole: 'DELI_CHEF',
      recipeId: fifoRecipe.id,
      batchOutput: 2,
      enforceStockCheck: true,
    });
    await assert.rejects(
      () => voidProductionBatch(opOnB, staff.id),
      (error) =>
        error instanceof ProductionBatchStateError && error.code === 'BATCH_NOT_FOUND'
    );

    const foreignDeliveryId = randomUUID();
    extraReceivingDeliveryIds.push(foreignDeliveryId);
    await prisma.receivingDelivery.create({
      data: {
        id: foreignDeliveryId,
        payloadHash: 'hash-b',
        itemName: saleProduct.name,
        casesReceived: 1,
        caseCost: 10,
        packSize: 1,
        splitFactor: 1,
        unitsAdded: 1,
        productName: saleProduct.name,
        storeId: storeB.id,
      },
    });
    await assert.rejects(
      async () => {
        await postReceipt({
          itemName: saleProduct.name,
          casesReceived: 1,
          caseCost: 10,
          packSize: 1,
          splitFactor: 1,
          retailPrice: 2,
          externalLogId: foreignDeliveryId,
          delivery: { payloadHash: 'hash-b' },
        });
      },
      (error) => error instanceof ReceivingDeliveryConflict
    );

    const sameDeliveryId = randomUUID();
    const payloadHash = receivingDeliveryPayloadHash({
      itemName: shelfProduct.name,
      productId: shelfProduct.id,
      casesReceived: 1,
      caseCost: 10,
      packSize: 12,
      splitFactor: 1,
    });
    const firstReceipt = await postReceipt({
      itemName: shelfProduct.name,
      productId: shelfProduct.id,
      casesReceived: 1,
      caseCost: 10,
      packSize: 12,
      splitFactor: 1,
      retailPrice: 3,
      department: 'PRODUCE',
      externalLogId: sameDeliveryId,
      delivery: { payloadHash, productId: shelfProduct.id },
    });
    assert.equal('posted' in firstReceipt && firstReceipt.posted, true);
    const secondReceipt = await postReceipt({
      itemName: shelfProduct.name,
      productId: shelfProduct.id,
      casesReceived: 1,
      caseCost: 10,
      packSize: 12,
      splitFactor: 1,
      retailPrice: 3,
      department: 'PRODUCE',
      externalLogId: sameDeliveryId,
      delivery: { payloadHash, productId: shelfProduct.id },
    });
    assert.equal('idempotent' in secondReceipt && secondReceipt.idempotent, true);

    const mappingBase = csvColumnMappingSchema.parse({
      sku: 'PLU',
      qty: 'Qty',
      unit: 'Unit',
      revenue: 'Amount',
      date: 'Sold',
    });
    await saveCsvColumnMapping(storeA.id, mappingBase);
    await saveCsvColumnMapping(storeB.id, csvColumnMappingSchema.parse({ ...mappingBase, sku: 'SKU' }));
    assert.notDeepEqual(await loadCsvColumnMapping(storeA.id), await loadCsvColumnMapping(storeB.id));

    const sku = `${tag}-csv-sku`;
    const csvProduct = await prisma.product.create({
      data: {
        name: `CSV ${tag}`,
        department: 'GROCERY',
        retailPrice: 5,
        catalogActive: true,
        barcode: sku,
      },
    });
    extraProductIds.push(csvProduct.id);
    await prisma.pOSMapping.create({
      data: {
        externalSku: sku,
        posSystem: 'DEFAULT',
        productId: csvProduct.id,
        isActive: true,
      },
    });
    await seedFloorPair(tag, csvProduct.id, staff.id, storeB.id, 5);
    const csvBody = ['PLU,Qty,Unit,Amount,Sold', `${sku},1,each,5.00,01/01/2099`].join('\n');
    await saveCsvColumnMapping(storeB.id, mappingBase);
    const csvResult = await confirmCsvSales({
      csv: csvBody,
      mapping: mappingBase,
      storeId: storeB.id,
      staffId: staff.id,
    });
    assert.ok(csvResult.posted >= 1 || csvResult.alreadyPosted >= 1);
    assert.ok(
      await prisma.inventoryTransaction.findFirst({
        where: {
          productId: csvProduct.id,
          transactionType: TransactionType.Sale,
          storeId: storeB.id,
        },
      })
    );
  } finally {
    await cleanupTag(tag, cleanupOpts());
  }
});