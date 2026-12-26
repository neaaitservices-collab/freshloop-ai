import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  InventoryLocation,
  PosConnectionStatus,
  PosProvider,
  TransactionType,
} from '@prisma/client';
import { POST as postPosWebhook } from '@/app/api/pos/webhook/route';
import { prisma } from '@/lib/db/prisma';
import { mergeCatalogSkusWithLedger } from '@/lib/domains/catalog/mergeProducts';
import { executeBundleSale, getMovingAverageCost, getMovingAverageCostMap } from '@/lib/domains/inventory/ledger';
import { rebuildLotsFromLedger } from '@/lib/domains/inventory/rebuildLots';
import { rescaleOnHandForPackChange } from '@/lib/domains/inventory/packSizeRescale';
import { postProductReceipt, setStockCases } from '@/lib/domains/inventory/stock';
import { executeManufacturingBatch } from '@/lib/domains/manufacturing/executeBatch';
import { netRecognizedRevenue, postPosSales } from '@/lib/domains/pos/postPosSale';
import type { PosSale } from '@/lib/domains/pos/types';
import { posWebhookBodySchema } from '@/lib/security/schemas/posWebhook';
import {
  POS_WEBHOOK_TEST_SECRET,
  posWebhookJsonRequest,
  readJsonResponse,
} from '@/lib/testing/posWebhookHttp';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

const ciOnly = !canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function scopeFor(storeId: string, defaultStoreId: string): OperationalStoreScope {
  return {
    storeId,
    defaultStoreId,
    isDefaultStore: storeId === defaultStoreId,
    multiStore: true,
  };
}

async function createStoreManager(tag: string, storeId: string) {
  return prisma.user.create({
    data: {
      name: `Mgr ${tag}`,
      email: `mgr-${tag}@costs-lots.test`,
      position: 'Store manager',
      role: 'STORE_MANAGER',
      passwordHash: 'test',
      storeId,
    },
  });
}

async function ensureTwoStores(tag: string): Promise<{
  storeA: { id: string };
  storeB: { id: string };
  createdIds: string[];
}> {
  const createdIds: string[] = [];
  let stores = await prisma.store.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (stores.length === 0) {
    const created = await prisma.store.create({
      data: { slug: `${tag}-a`, name: `MAC A ${tag}` },
      select: { id: true },
    });
    createdIds.push(created.id);
    stores = [created];
  }
  if (stores.length < 2) {
    const created = await prisma.store.create({
      data: { slug: `${tag}-b`, name: `MAC B ${tag}` },
      select: { id: true },
    });
    createdIds.push(created.id);
    stores = await prisma.store.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
  }
  return { storeA: stores[0]!, storeB: stores[1]!, createdIds };
}

async function receiveAt(input: {
  productId: string;
  storeId: string;
  qty: number;
  cost: number;
  location: InventoryLocation;
  referenceId: string;
}) {
  const row = await prisma.inventoryTransaction.create({
    data: {
      productId: input.productId,
      staffId: 'mac-store-test',
      qtyChange: input.qty,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: input.location,
      unitCostAtTime: input.cost,
      referenceId: input.referenceId,
      storeId: input.storeId,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: input.productId,
      location: input.location,
      qtyRemaining: input.qty,
      unitCostAtTime: input.cost,
      receiveReferenceId: input.referenceId,
      receiveTransactionId: row.id,
      storeId: input.storeId,
    },
  });
  return row;
}

test('store-scoped MAC ignores the other store and falls back per store', { skip: ciOnly }, async (t) => {
  const tag = `mac-scope-${Date.now()}`;
  const { storeA, storeB, createdIds } = await ensureTwoStores(tag);
  const product = await prisma.product.create({
    data: {
      name: `MAC product ${tag}`,
      department: 'PRODUCE',
      standardCost: 3.5,
      retailPrice: 6,
    },
  });
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
    if (createdIds.length > 0) {
      await prisma.store.deleteMany({ where: { id: { in: createdIds } } });
    }
  });

  await receiveAt({
    productId: product.id,
    storeId: storeA.id,
    qty: 10,
    cost: 4,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-a`,
  });
  const scopeA = scopeFor(storeA.id, storeA.id);
  const scopeB = scopeFor(storeB.id, storeA.id);
  assert.equal(await getMovingAverageCost(product.id, prisma, scopeA), 4);
  assert.equal(await getMovingAverageCost(product.id, prisma, scopeB), 3.5);

  await receiveAt({
    productId: product.id,
    storeId: storeB.id,
    qty: 5,
    cost: 10,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-b`,
  });
  assert.equal(await getMovingAverageCost(product.id, prisma, scopeA), 4);
  assert.equal(await getMovingAverageCost(product.id, prisma, scopeB), 10);

  const inflowOnly = await prisma.product.create({
    data: {
      name: `MAC inflow ${tag}`,
      department: 'DELI_KITCHEN',
      standardCost: 1.25,
      retailPrice: 4,
      isManufactured: true,
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: inflowOnly.id } });
    await prisma.product.delete({ where: { id: inflowOnly.id } });
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: inflowOnly.id,
      staffId: 'mac-store-test',
      qtyChange: 4,
      transactionType: TransactionType.Production_Output,
      fromLocation: InventoryLocation.Kitchen_Prep,
      toLocation: InventoryLocation.Deli_Grab_N_Go,
      unitCostAtTime: 7.5,
      referenceId: `${tag}-inflow-b`,
      storeId: storeB.id,
    },
  });
  assert.equal(await getMovingAverageCost(inflowOnly.id, prisma, scopeB), 7.5);
  assert.equal(await getMovingAverageCost(inflowOnly.id, prisma, scopeA), 1.25);

  const unscoped = await getMovingAverageCost(product.id);
  const single = await getMovingAverageCost(product.id, prisma, {
    storeId: storeA.id,
    defaultStoreId: storeA.id,
    isDefaultStore: true,
    multiStore: false,
  });
  assert.equal(single, unscoped);
});

test('bundle sale, production, and catalog merge use the store MAC', { skip: ciOnly }, async (t) => {
  const tag = `mac-callers-${Date.now()}`;
  const { storeA, storeB, createdIds } = await ensureTwoStores(tag);
  const staff = await createStoreManager(tag, storeB.id);
  const product = await prisma.product.create({
    data: {
      name: `MAC caller ${tag}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 5,
      catalogActive: true,
    },
  });
  const bundle = await prisma.bundle.create({
    data: {
      name: `MAC bundle ${tag}`,
      bundleSku: `${tag}-bundle`,
      bundlePrice: 8,
      isActive: true,
      items: { create: [{ productId: product.id, quantity: 1 }] },
    },
  });
  t.after(async () => {
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
    if (createdIds.length > 0) {
      await prisma.store.deleteMany({ where: { id: { in: createdIds } } });
    }
    await prisma.user.delete({ where: { id: staff.id } }).catch(() => undefined);
  });

  await receiveAt({
    productId: product.id,
    storeId: storeA.id,
    qty: 8,
    cost: 4,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-recv-a`,
  });
  await receiveAt({
    productId: product.id,
    storeId: storeB.id,
    qty: 8,
    cost: 11,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-recv-b`,
  });

  await executeBundleSale(bundle.bundleSku, `${tag}-bundle-b`, {
    staffId: staff.id,
    quantitySold: 1,
    storeId: storeB.id,
  });
  const bundleRow = await prisma.inventoryTransaction.findFirst({
    where: { referenceId: `${tag}-bundle-b`, productId: product.id },
    select: { unitCostAtTime: true, storeId: true },
  });
  assert.equal(bundleRow?.storeId, storeB.id);
  assert.equal(bundleRow?.unitCostAtTime, 11);

  const source = await prisma.product.create({
    data: {
      name: `MAC merge src ${tag}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 5,
      catalogActive: true,
    },
  });
  const target = await prisma.product.create({
    data: {
      name: `MAC merge tgt ${tag}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 5,
      catalogActive: true,
    },
  });
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({
      where: { productId: { in: [source.id, target.id] } },
    });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [source.id, target.id] } },
    });
    await prisma.product.deleteMany({ where: { id: { in: [source.id, target.id] } } });
  });
  await receiveAt({
    productId: source.id,
    storeId: storeA.id,
    qty: 3,
    cost: 4,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-merge-a`,
  });
  await receiveAt({
    productId: source.id,
    storeId: storeB.id,
    qty: 3,
    cost: 12,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-merge-b`,
  });
  await mergeCatalogSkusWithLedger({
    primaryId: target.id,
    mergeProductIds: [source.id],
    staffId: staff.id,
  });
  const mergeB = await prisma.inventoryTransaction.findFirst({
    where: {
      productId: target.id,
      storeId: storeB.id,
      qtyChange: { gt: 0 },
    },
    select: { unitCostAtTime: true },
  });
  const mergeA = await prisma.inventoryTransaction.findFirst({
    where: {
      productId: target.id,
      storeId: storeA.id,
      qtyChange: { gt: 0 },
    },
    select: { unitCostAtTime: true },
  });
  assert.equal(mergeA?.unitCostAtTime, 4);
  assert.equal(mergeB?.unitCostAtTime, 12);

  const ingredient = await prisma.product.create({
    data: {
      name: `MAC mfg in ${tag}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
    },
  });
  const output = await prisma.product.create({
    data: {
      name: `MAC mfg out ${tag}`,
      department: 'DELI_KITCHEN',
      standardCost: 1,
      retailPrice: 9,
      isManufactured: true,
    },
  });
  const recipe = await prisma.recipe.create({
    data: {
      name: `MAC recipe ${tag}`,
      outputProductId: output.id,
      yieldPortions: 2,
      targetRetailPrice: 9,
      laborHours: 0,
      packagingCostPerUnit: 0,
      instructions: '',
      bomLines: {
        create: {
          ingredientProductId: ingredient.id,
          quantityRequired: 1,
          unit: 'UNIT',
          allowVariance: true,
        },
      },
    },
  });
  t.after(async () => {
    await prisma.manufacturingOperation.deleteMany({
      where: { recipeId: recipe.id },
    });
    await prisma.recipeBOM.deleteMany({ where: { recipeId: recipe.id } });
    await prisma.recipe.delete({ where: { id: recipe.id } });
    await prisma.inventoryLot.deleteMany({
      where: { productId: { in: [ingredient.id, output.id] } },
    });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [ingredient.id, output.id] } },
    });
    await prisma.product.deleteMany({ where: { id: { in: [ingredient.id, output.id] } } });
  });
  await receiveAt({
    productId: ingredient.id,
    storeId: storeA.id,
    qty: 6,
    cost: 2,
    location: InventoryLocation.Kitchen_Prep,
    referenceId: `${tag}-kit-a`,
  });
  await receiveAt({
    productId: ingredient.id,
    storeId: storeB.id,
    qty: 6,
    cost: 9,
    location: InventoryLocation.Kitchen_Prep,
    referenceId: `${tag}-kit-b`,
  });
  const operationId = randomUUID();
  await executeManufacturingBatch({
    operationId,
    staffId: staff.id,
    staffRole: 'STORE_MANAGER',
    recipeId: recipe.id,
    batchOutput: 2,
    enforceStockCheck: true,
  });
  const consume = await prisma.inventoryTransaction.findFirst({
    where: {
      productId: ingredient.id,
      transactionType: TransactionType.Production_Consume,
    },
    select: { unitCostAtTime: true, storeId: true },
  });
  assert.equal(consume?.storeId, storeA.id);
  assert.equal(consume?.unitCostAtTime, 2);
  const outputLot = await prisma.inventoryLot.findFirst({
    where: { productId: output.id, qtyRemaining: { gt: 0 } },
    select: { storeId: true },
  });
  assert.equal(outputLot?.storeId, consume?.storeId);
});

test('invoice OCR guardrail map stays store-scoped in multi-store mode', { skip: ciOnly }, async (t) => {
  const route = readFileSync('app/api/invoice-ocr/route.ts', 'utf8');
  assert.match(route, /getOperationalStoreForRequest/);
  assert.match(route, /ocrStoreScope\.multiStore \? ocrStoreScope : undefined/);

  const tag = `mac-ocr-${Date.now()}`;
  const { storeA, storeB, createdIds } = await ensureTwoStores(tag);
  const product = await prisma.product.create({
    data: {
      name: `MAC ocr ${tag}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 5,
    },
  });
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
    if (createdIds.length > 0) {
      await prisma.store.deleteMany({ where: { id: { in: createdIds } } });
    }
  });
  await receiveAt({
    productId: product.id,
    storeId: storeA.id,
    qty: 4,
    cost: 3,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-a`,
  });
  await receiveAt({
    productId: product.id,
    storeId: storeB.id,
    qty: 4,
    cost: 8,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-b`,
  });
  const mapB = await getMovingAverageCostMap(
    [product.id],
    prisma,
    undefined,
    scopeFor(storeB.id, storeA.id)
  );
  assert.equal(mapB.get(product.id), 8);
});

test('receipts, admin override, rebuild, and pack rescale stay store-scoped', { skip: ciOnly }, async (t) => {
  const tag = `lot-scope-${Date.now()}`;
  const { storeA, storeB, createdIds } = await ensureTwoStores(tag);
  const staff = await createStoreManager(tag, storeB.id);
  const product = await prisma.product.create({
    data: {
      name: `Lot scope ${tag}`,
      department: 'PRODUCE',
      standardCost: 2,
      retailPrice: 4,
      casePackSize: 1,
      receivePackSize: 1,
      splitFactor: 1,
    },
  });
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
    if (createdIds.length > 0) {
      await prisma.store.deleteMany({ where: { id: { in: createdIds } } });
    }
    await prisma.user.delete({ where: { id: staff.id } }).catch(() => undefined);
  });

  await postProductReceipt({
    productId: product.id,
    quantityUnits: 5,
    unitCostAtTime: 2.5,
    staffId: staff.id,
    referenceId: `${tag}-receipt-a`,
  });
  const receipt = await prisma.inventoryTransaction.findFirst({
    where: { referenceId: `${tag}-receipt-a` },
    select: { id: true, storeId: true },
  });
  const receiptLot = await prisma.inventoryLot.findFirst({
    where: { receiveTransactionId: receipt?.id },
    select: { storeId: true },
  });
  assert.equal(receipt?.storeId, storeA.id);
  assert.equal(receiptLot?.storeId, receipt?.storeId);

  await receiveAt({
    productId: product.id,
    storeId: storeB.id,
    qty: 7,
    cost: 2,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-keep-b`,
  });
  const lotsBeforeB = await prisma.inventoryLot.findMany({
    where: { productId: product.id, storeId: storeB.id },
    select: { id: true, qtyRemaining: true },
  });
  await rebuildLotsFromLedger({ productIds: [product.id] });
  const lotsA = await prisma.inventoryLot.findMany({
    where: { productId: product.id, storeId: storeA.id },
  });
  const lotsB = await prisma.inventoryLot.findMany({
    where: { productId: product.id, storeId: storeB.id },
  });
  assert.equal(
    lotsA.reduce((sum, lot) => sum + lot.qtyRemaining, 0),
    5
  );
  assert.equal(
    lotsB.reduce((sum, lot) => sum + lot.qtyRemaining, 0),
    7
  );
  assert.ok(lotsBeforeB.length > 0);

  await prisma.$transaction(async (tx) => {
    await rescaleOnHandForPackChange(tx, product.id, 1, 2);
  });
  const packRows = await prisma.inventoryTransaction.findMany({
    where: { productId: product.id, staffId: 'PACK-SIZE-RESCALE' },
    select: { referenceId: true, storeId: true },
  });
  assert.ok(packRows.length >= 2);
  const refs = new Set(packRows.map((row) => row.referenceId));
  assert.equal(refs.size, packRows.length);
  for (const row of packRows) {
    assert.ok(row.referenceId?.endsWith(`:${row.storeId}`));
  }

  await setStockCases(product.id, 12, staff.id);
  const overrideRow = await prisma.inventoryTransaction.findFirst({
    where: { productId: product.id, notes: { contains: 'Admin stock override' } },
    orderBy: { timestamp: 'desc' },
    select: { id: true, storeId: true },
  });
  assert.equal(overrideRow?.storeId, storeA.id);
  const overrideLot = await prisma.inventoryLot.findFirst({
    where: { receiveTransactionId: overrideRow?.id },
    select: { storeId: true },
  });
  if (overrideLot) {
    assert.equal(overrideLot.storeId, overrideRow?.storeId);
  }
});

test('POS webhook store identity and refund lots', { skip: ciOnly }, async (t) => {
  const parsed = posWebhookBodySchema.parse({
    externalRef: 'REF-STORE',
    storeId: '  store-1  ',
    lines: [{ productId: 'p1', quantity: 1 }],
  });
  assert.equal(parsed.storeId, 'store-1');

  const tag = `pos-store-${Date.now()}`;
  const { storeA, storeB, createdIds } = await ensureTwoStores(tag);
  const connectionRef: { id?: string } = {};
  const product = await prisma.product.create({
    data: {
      name: `POS store ${tag}`,
      department: 'GROCERY',
      standardCost: 2,
      retailPrice: 5,
    },
  });
  const prevSecret = process.env.POS_WEBHOOK_SECRET;
  process.env.POS_WEBHOOK_SECRET = POS_WEBHOOK_TEST_SECRET;
  t.after(async () => {
    if (prevSecret === undefined) delete process.env.POS_WEBHOOK_SECRET;
    else process.env.POS_WEBHOOK_SECRET = prevSecret;
    await prisma.ledgerIdempotencyKey.deleteMany({
      where: { key: { contains: tag } },
    });
    if (connectionRef.id) {
      await prisma.posSaleImport.deleteMany({ where: { connectionId: connectionRef.id } });
      await prisma.posConnection.deleteMany({ where: { id: connectionRef.id } });
    }
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
    if (createdIds.length > 0) {
      await prisma.store.deleteMany({ where: { id: { in: createdIds } } });
    }
  });

  await receiveAt({
    productId: product.id,
    storeId: storeA.id,
    qty: 10,
    cost: 2,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-a`,
  });
  await receiveAt({
    productId: product.id,
    storeId: storeB.id,
    qty: 10,
    cost: 2,
    location: InventoryLocation.Retail_Floor,
    referenceId: `${tag}-b`,
  });

  const omitted = await readJsonResponse(
    await postPosWebhook(
      posWebhookJsonRequest(
        {
          externalRef: `${tag}-omit`,
          lines: [{ productId: product.id, quantity: 1, location: 'floor' }],
        },
        { clientIp: `${tag}-omit` }
      )
    )
  );
  assert.equal(omitted.status, 200);
  const omittedRow = await prisma.inventoryTransaction.findFirst({
    where: { referenceId: `${tag}-omit` },
    select: { storeId: true },
  });
  assert.ok(omittedRow?.storeId === storeA.id || omittedRow?.storeId == null);

  const unknown = await readJsonResponse(
    await postPosWebhook(
      posWebhookJsonRequest(
        {
          externalRef: `${tag}-unknown`,
          storeId: 'missing-store-id',
          lines: [{ productId: product.id, quantity: 1, location: 'floor' }],
        },
        { clientIp: `${tag}-unknown` }
      )
    )
  );
  assert.equal(unknown.status, 422);
  assert.equal(
    await prisma.inventoryTransaction.count({ where: { referenceId: `${tag}-unknown` } }),
    0
  );

  const firstB = await readJsonResponse(
    await postPosWebhook(
      posWebhookJsonRequest(
        {
          externalRef: `${tag}-shared`,
          storeId: storeB.id,
          lines: [{ productId: product.id, quantity: 1, location: 'floor' }],
        },
        { clientIp: `${tag}-b1` }
      )
    )
  );
  assert.equal(firstB.status, 200);
  const firstA = await readJsonResponse(
    await postPosWebhook(
      posWebhookJsonRequest(
        {
          externalRef: `${tag}-shared`,
          storeId: storeA.id,
          lines: [{ productId: product.id, quantity: 1, location: 'floor' }],
        },
        { clientIp: `${tag}-a1` }
      )
    )
  );
  assert.equal(firstA.status, 200);
  assert.equal(firstA.body.idempotent, false);
  const sharedRows = await prisma.inventoryTransaction.findMany({
    where: { referenceId: `${tag}-shared` },
    select: { storeId: true },
  });
  assert.equal(sharedRows.length, 2);
  assert.deepEqual(
    new Set(sharedRows.map((row) => row.storeId)),
    new Set([storeA.id, storeB.id])
  );

  const replayB = await readJsonResponse(
    await postPosWebhook(
      posWebhookJsonRequest(
        {
          externalRef: `${tag}-shared`,
          storeId: storeB.id,
          lines: [{ productId: product.id, quantity: 1, location: 'floor' }],
        },
        { clientIp: `${tag}-b2` }
      )
    )
  );
  assert.equal(replayB.status, 200);
  assert.equal(replayB.body.idempotent, true);

  const connection = await prisma.posConnection.create({
    data: {
      storeId: storeB.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  connectionRef.id = connection.id;
  const sale: PosSale = {
    storeId: storeB.id,
    productId: product.id,
    externalItemId: `ext-${tag}`,
    externalOrderId: `ord-${tag}`,
    externalLineId: `line-${tag}`,
    quantity: 2,
    unitLabel: 'each',
    lineRevenueCad: 10,
    soldAt: new Date(),
    isRefund: false,
  };
  await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: storeB.id,
    staffId: 'test-staff',
    sales: [sale],
    allowNegativeStock: true,
  });
  const refund: PosSale = { ...sale, externalLineId: `refund-${tag}`, isRefund: true };
  const refundResult = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: storeB.id,
    staffId: 'test-staff',
    sales: [refund],
  });
  assert.equal(refundResult.refunds, 1);
  const refundRow = await prisma.inventoryTransaction.findFirst({
    where: {
      productId: product.id,
      storeId: storeB.id,
      qtyChange: { gt: 0 },
      transactionType: TransactionType.Sale,
    },
    orderBy: { timestamp: 'desc' },
  });
  assert.ok(refundRow);
  const lotForRefund = await prisma.inventoryLot.findFirst({
    where: { receiveTransactionId: refundRow.id },
  });
  assert.ok(lotForRefund);
  assert.equal(lotForRefund.storeId, storeB.id);
  assert.equal(lotForRefund.qtyRemaining, 2);
  assert.equal(
    await prisma.inventoryLot.count({
      where: { receiveTransactionId: refundRow.id, storeId: storeA.id },
    }),
    0
  );

  const amountOnly: PosSale = {
    ...sale,
    externalLineId: `amt-${tag}`,
    isRefund: true,
    amountOnlyRefund: true,
    quantity: 0,
    lineRevenueCad: 4,
  };
  const beforeAmountLots = await prisma.inventoryLot.count({ where: { productId: product.id } });
  const amountResult = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: storeB.id,
    staffId: 'test-staff',
    sales: [amountOnly],
  });
  assert.equal(amountResult.amountOnlyRefunds, 1);
  assert.equal(await prisma.inventoryLot.count({ where: { productId: product.id } }), beforeAmountLots);

  const revenueRows = await prisma.inventoryTransaction.findMany({
    where: { productId: product.id, transactionType: TransactionType.Sale },
    select: { qtyChange: true, transactionType: true, realizedLineRevenue: true },
  });
  assert.equal(typeof netRecognizedRevenue(revenueRows), 'number');
});

test('createLotOnReceive callers pass the ledger store stamp', () => {
  const files = [
    'lib/domains/inventory/stock.ts',
    'lib/domains/inventory/countSessions/countSessionApprove.ts',
    'lib/domains/manufacturing/executeBatch.ts',
    'lib/domains/stores/operationalWriteStoreScope.ts',
    'lib/domains/inventory/ledger.ts',
    'lib/domains/inventory/rebuildLots.ts',
  ];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /createLotOnReceive\(/);
    assert.match(src, /storeId:/);
  }
});
