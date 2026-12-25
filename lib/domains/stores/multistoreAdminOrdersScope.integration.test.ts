import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  Department,
  InventoryLocation,
  SupplierPriceListStatus,
  TransactionType,
  UnitType,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { mergeCatalogSkusWithLedger } from '@/lib/domains/catalog/mergeProducts';
import { rescaleOnHandForPackChange } from '@/lib/domains/inventory/packSizeRescale';
import { applyRetailMarkdown } from '@/lib/domains/inventory/stock';
import { listPurchaseOrders } from '@/lib/domains/orders/purchaseOrderEmailStore';
import { loadActivePriceListLines } from '@/lib/domains/suppliers/abovePriceList';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

const ciOnly = !canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL);

async function multiStoreBase() {
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const storeB = await prisma.store.create({
    data: {
      name: `MS admin B ${Date.now()}`,
      slug: `ms-admin-b-${randomUUID().slice(0, 8)}`,
      timezone: 'America/Toronto',
    },
  });
  const requestBase = await getOperationalStoreForRequest();
  const scopeA = scopeForStoreId(defaultStoreId, {
    ...requestBase,
    multiStore: true,
    defaultStoreId,
  });
  const scopeB = scopeForStoreId(storeB.id, {
    ...requestBase,
    multiStore: true,
    defaultStoreId,
  });
  return { defaultStoreId, storeB, scopeA, scopeB };
}

test('pack-size rescale stamps per-store adjustments', { skip: ciOnly }, async (t) => {
  const tag = `ms-pack-${Date.now()}`;
  const { defaultStoreId, storeB, scopeA, scopeB } = await multiStoreBase();
  const product = await prisma.product.create({
    data: {
      name: `Pack rescale ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      receivePackSize: 12,
      casePackSize: 12,
      splitFactor: 1,
      standardCost: 2,
      retailPrice: 5,
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  for (const [storeId, qty] of [
    [defaultStoreId, 24],
    [storeB.id, 12],
  ] as const) {
    const ref = `${tag}-${storeId.slice(0, 6)}`;
    await prisma.inventoryTransaction.create({
      data: {
        productId: product.id,
        staffId: 'test',
        qtyChange: qty,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 2,
        referenceId: ref,
        storeId,
      },
    });
    await prisma.inventoryLot.create({
      data: {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qtyRemaining: qty,
        unitCostAtTime: 2,
        receiveReferenceId: `${ref}-lot`,
        storeId,
      },
    });
  }

  await prisma.product.update({
    where: { id: product.id },
    data: { receivePackSize: 24, casePackSize: 24 },
  });

  await prisma.$transaction(async (tx) => {
    await rescaleOnHandForPackChange(tx, product.id, 12, 24);
  });

  const adjustments = await prisma.inventoryTransaction.findMany({
    where: { productId: product.id, transactionType: TransactionType.Adjustment },
  });
  assert.equal(adjustments.length, 2);
  const byStore = new Map(adjustments.map((row) => [row.storeId, row.qtyChange]));
  assert.equal(byStore.get(defaultStoreId), 24);
  assert.equal(byStore.get(storeB.id), 12);
  void scopeA;
  void scopeB;
});

test('catalog merge moves stock per store with per-store reference', { skip: ciOnly }, async (t) => {
  const tag = `ms-merge-${Date.now()}`;
  const { defaultStoreId, storeB } = await multiStoreBase();
  const primary = await prisma.product.create({
    data: {
      name: `Primary ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      standardCost: 3,
      retailPrice: 6,
    },
  });
  const source = await prisma.product.create({
    data: {
      name: `Source ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      standardCost: 3,
      retailPrice: 6,
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [primary.id, source.id] } },
    });
    await prisma.inventoryLot.deleteMany({
      where: { productId: { in: [primary.id, source.id] } },
    });
    await prisma.product.deleteMany({ where: { id: { in: [primary.id, source.id] } } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  for (const [storeId, qty] of [
    [defaultStoreId, 5],
    [storeB.id, 8],
  ] as const) {
    const ref = `${tag}-src-${storeId.slice(0, 6)}`;
    await prisma.inventoryTransaction.create({
      data: {
        productId: source.id,
        staffId: 'test',
        qtyChange: qty,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 3,
        referenceId: ref,
        storeId,
      },
    });
    await prisma.inventoryLot.create({
      data: {
        productId: source.id,
        location: InventoryLocation.Retail_Floor,
        qtyRemaining: qty,
        unitCostAtTime: 3,
        receiveReferenceId: `${ref}-lot`,
        storeId,
      },
    });
  }

  const first = await mergeCatalogSkusWithLedger({
    primaryId: primary.id,
    mergeProductIds: [source.id],
    staffId: 'merge-test',
  });
  assert.ok(first.unitsMoved >= 13);

  const second = await mergeCatalogSkusWithLedger({
    primaryId: primary.id,
    mergeProductIds: [source.id],
    staffId: 'merge-test',
  });
  assert.equal(second.unitsMoved, 0);

  const primaryLots = await prisma.inventoryLot.findMany({
    where: { productId: primary.id, qtyRemaining: { gt: 0 } },
  });
  const storeIds = new Set(primaryLots.map((lot) => lot.storeId));
  assert.ok(storeIds.has(defaultStoreId));
  assert.ok(storeIds.has(storeB.id));
});

test('purchase order history and receipts respect store scope', { skip: ciOnly }, async (t) => {
  const tag = `ms-po-${Date.now()}`;
  const { defaultStoreId, storeB, scopeA, scopeB } = await multiStoreBase();
  const supplier = await prisma.supplier.create({
    data: { name: `PO supplier ${tag}` },
  });
  const product = await prisma.product.create({
    data: {
      name: `PO line ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
    },
  });
  t.after(async () => {
    await prisma.purchaseOrderEmail.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const lineKey = `lk-${tag}`;
  await prisma.purchaseOrderEmail.createMany({
    data: [
      {
        supplierId: supplier.id,
        supplierName: supplier.name,
        toEmail: 'a@test',
        fromEmail: '',
        subject: 'A',
        body: 'A',
        lineKey,
        productIds: [product.id],
        status: 'OPENED',
        storeId: defaultStoreId,
      },
      {
        supplierId: supplier.id,
        supplierName: supplier.name,
        toEmail: 'b@test',
        fromEmail: '',
        subject: 'B',
        body: 'B',
        lineKey,
        productIds: [product.id],
        status: 'OPENED',
        storeId: storeB.id,
      },
    ],
  });

  const listA = await listPurchaseOrders([supplier.id], scopeA);
  const listB = await listPurchaseOrders([supplier.id], scopeB);
  assert.equal(listA.length, 1);
  assert.equal(listB.length, 1);
  assert.notEqual(listA[0]?.id, listB[0]?.id);

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'recv',
      qtyChange: 1,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `${tag}-recv-a`,
      storeId: defaultStoreId,
    },
  });

  const listAfterA = await listPurchaseOrders([supplier.id], scopeB);
  assert.equal(listAfterA[0]?.open, true);
});

test('supplier price lists are isolated per store', { skip: ciOnly }, async (t) => {
  const tag = `ms-pl-${Date.now()}`;
  const { defaultStoreId, storeB, scopeA, scopeB } = await multiStoreBase();
  const supplier = await prisma.supplier.create({
    data: { name: `PL supplier ${tag}` },
  });
  t.after(async () => {
    await prisma.supplierPriceListLine.deleteMany({
      where: { list: { supplierId: supplier.id } },
    });
    await prisma.supplierPriceList.deleteMany({ where: { supplierId: supplier.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  await prisma.supplierPriceList.create({
    data: {
      storeId: defaultStoreId,
      supplierId: supplier.id,
      effectiveFrom: new Date(),
      uploadedBy: 'test',
      status: SupplierPriceListStatus.ACTIVE,
      sourceFileName: `a-${tag}.csv`,
      lines: {
        create: {
          rawName: 'Line A',
          unitCost: 1,
          unit: 'ea',
        },
      },
    },
  });
  await prisma.supplierPriceList.create({
    data: {
      storeId: storeB.id,
      supplierId: supplier.id,
      effectiveFrom: new Date(),
      uploadedBy: 'test',
      status: SupplierPriceListStatus.ACTIVE,
      sourceFileName: `b-${tag}.csv`,
      lines: {
        create: {
          rawName: 'Line B',
          unitCost: 2,
          unit: 'ea',
        },
      },
    },
  });

  const linesA = await loadActivePriceListLines(prisma, supplier.id, scopeA);
  const linesB = await loadActivePriceListLines(prisma, supplier.id, scopeB);
  assert.equal(linesA[0]?.rawName, 'Line A');
  assert.equal(linesB[0]?.rawName, 'Line B');
});

test('retail markdown quantity uses operational floor stock not all stores', { skip: ciOnly }, async (t) => {
  const tag = `ms-md-${Date.now()}`;
  const { defaultStoreId, storeB } = await multiStoreBase();
  const product = await prisma.product.create({
    data: {
      name: `Markdown ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      standardCost: 4,
      retailPrice: 10,
      regularRetailPrice: 10,
    },
  });
  t.after(async () => {
    await prisma.markdownEvent.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'test',
      qtyChange: 2,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 4,
      referenceId: `${tag}-floor-a`,
      storeId: defaultStoreId,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'test',
      qtyChange: 50,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 4,
      referenceId: `${tag}-floor-b`,
      storeId: storeB.id,
    },
  });

  const result = await applyRetailMarkdown(product.id, 'staff-md', 30);
  const event = await prisma.markdownEvent.findFirst({
    where: { productId: product.id },
    orderBy: { createdAt: 'desc' },
  });
  assert.equal(event?.quantityUnits, 2);
  void result;
});