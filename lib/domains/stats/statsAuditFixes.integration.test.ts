import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { Department, InventoryLocation, TransactionType } from '@prisma/client';
import { prisma, VOLUMETRIC_SCRAP_REF_PREFIX } from '@/lib/domains/inventory/ledger';
import { postInvoiceReceiptBatch } from '@/lib/domains/receiving/invoiceReceiptBatch';
import type { ReceivingLogPostInput } from '@/lib/domains/receiving/receivingLogPost';
import { postReceipt } from '@/lib/domains/inventory/stock';
import { loadAdminSalesMargin } from '@/lib/domains/stats/adminSalesMargin';
import { loadAdminSalesMarginByDepartment } from '@/lib/domains/stats/adminSalesMarginByDepartment';
import { loadCogsByItem, loadInventoryByItem } from '@/lib/domains/stats/statsItemBreakdownsLoader';
import { loadNetSalesBreakdown } from '@/lib/domains/stats/netSalesBreakdownLoader';
import { getAdminPeriodFigures, invalidateStoreStats } from '@/lib/domains/stats/storeStats';
import { findLatestStoreSetting, invalidateStoreSettingCache } from '@/lib/domains/stats/storeSettingSelect';
import { torontoRange } from '@/lib/domains/stats/storeTime';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { storeScopedStockLevels } from '@/lib/domains/stats/storeScopedStockLevels';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';

const hasDb = canRunDbIntegrationTests();

function receivingLine(overrides: Partial<ReceivingLogPostInput>): ReceivingLogPostInput {
  return {
    itemName: 'AUDIT KALE',
    supplierCode: 'KALE',
    casesReceived: 1,
    caseCost: 67.5,
    packSize: 1,
    splitFactor: 1,
    retailUnit: 'units',
    marginMode: '40',
    currentRetailPrice: 0,
    department: 'PRODUCE',
    externalLogId: crypto.randomUUID(),
    ...overrides,
  };
}

test('Critical #1: invoice receipt normalizes case cost to unit cost on multi-pack SKU', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `audit-c1-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `BLACK KALE ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 2.8125,
      receiveCaseCost: 67.5,
      casePackSize: 24,
      receivePackSize: 1,
      splitFactor: 1,
      shelfLifeDays: 5,
    },
  });
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.receivingDelivery.deleteMany({ where: { catalogProductId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  const posted = await prisma.$transaction((tx) =>
    postInvoiceReceiptBatch(
      tx,
      [receivingLine({
        itemName: `BLACK KALE ${stamp}`,
        supplierCode: `K${stamp.slice(-4)}`,
        packChangeChoice: 'keep_saved',
      })],
      { staffId: 'audit-c1', supplierName: 'Produce Co', supplierId: null }
    )
  );
  assert.equal(posted.postedRows[0]?.stock.posted, true);
  const lot = await prisma.inventoryLot.findFirst({
    where: { productId: product.id },
    orderBy: { receivedAt: 'desc' },
  });
  assert.ok(lot);
  assert.equal(lot.unitCostAtTime, 2.8125);
  const refreshed = await prisma.product.findUnique({ where: { id: product.id } });
  assert.equal(refreshed?.casePackSize, 24);
});

test('receipt and invoice batch preserve yieldMultiplier on pack updates', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `audit-yield-${Date.now()}`;
  const receiptProduct = await prisma.product.create({
    data: {
      name: `YIELD RECEIPT ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 2.8125,
      receiveCaseCost: 67.5,
      casePackSize: 24,
      receivePackSize: 12,
      splitFactor: 1,
      yieldMultiplier: 2,
      shelfLifeDays: 5,
    },
  });
  const batchProduct = await prisma.product.create({
    data: {
      name: `YIELD BATCH ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 2.8125,
      receiveCaseCost: 67.5,
      casePackSize: 24,
      receivePackSize: 12,
      splitFactor: 1,
      yieldMultiplier: 2,
      shelfLifeDays: 5,
    },
  });
  t.after(async () => {
    const productIds = [receiptProduct.id, batchProduct.id];
    const deliveries = await prisma.receivingDelivery.findMany({
      where: { catalogProductId: { in: productIds } },
      select: { id: true },
    });
    const deliveryIds = deliveries.map((row) => row.id);
    if (deliveryIds.length > 0) {
      await prisma.ledgerIdempotencyKey.deleteMany({
        where: { key: { in: deliveryIds.map((id) => `recv:${id}`) } },
      });
      await prisma.receivingDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
    }
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  });

  const receipt = await postReceipt({
    itemName: receiptProduct.name,
    productId: receiptProduct.id,
    casesReceived: 1,
    caseCost: 67.5,
    packSize: 1,
    splitFactor: 1,
    packChangeChoice: 'keep_saved',
    retailPrice: 0,
    staffId: 'audit-yield-receipt',
    department: 'PRODUCE',
    supplier: 'Produce Co',
  });
  assert.equal(receipt.posted, true);
  const receiptReloaded = await prisma.product.findUnique({ where: { id: receiptProduct.id } });
  assert.equal(Number(receiptReloaded?.yieldMultiplier), 2);
  assert.equal(receiptReloaded?.casePackSize, 24);
  assert.equal(receiptReloaded?.receivePackSize, 12);

  const posted = await prisma.$transaction((tx) =>
    postInvoiceReceiptBatch(
      tx,
      [
        receivingLine({
          itemName: batchProduct.name,
          supplierCode: `Y${stamp.slice(-4)}`,
          productId: batchProduct.id,
          packChangeChoice: 'keep_saved',
        }),
      ],
      { staffId: 'audit-yield-batch', supplierName: 'Produce Co', supplierId: null }
    )
  );
  assert.equal(posted.postedRows[0]?.stock.posted, true);
  const batchReloaded = await prisma.product.findUnique({ where: { id: batchProduct.id } });
  assert.equal(Number(batchReloaded?.yieldMultiplier), 2);
  assert.equal(batchReloaded?.casePackSize, 24);
  assert.equal(batchReloaded?.receivePackSize, 12);
});

test('Critical #2: COGS lot pick is store-scoped and depletion-aware', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const range = torontoRange('2033-08-10', '2033-08-10');
  const stamp = `audit-c2-${Date.now()}`;
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const storeB = await prisma.store.create({
    data: { name: `Audit B ${stamp}`, slug: `audit-b-${stamp}`, timezone: 'America/Toronto' },
  });
  const product = await prisma.product.create({
    data: {
      name: `COGS scope ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 2,
      retailPrice: 8,
      shelfLifeDays: 4,
    },
  });
  const saleAt = new Date(range.startUtc.getTime() + 3 * 60 * 60 * 1000);
  const oldReceived = new Date(range.startUtc.getTime() - 7 * 24 * 60 * 60 * 1000);
  const newReceived = new Date(range.startUtc.getTime() - 24 * 60 * 60 * 1000);

  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
    invalidateStoreStats();
  });

  await prisma.inventoryLot.createMany({
    data: [
      {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qtyRemaining: 0,
        unitCostAtTime: 1,
        receivedAt: oldReceived,
        storeId: defaultStoreId,
      },
      {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qtyRemaining: 10,
        unitCostAtTime: 3,
        receivedAt: newReceived,
        storeId: defaultStoreId,
      },
      {
        productId: product.id,
        location: InventoryLocation.Retail_Floor,
        qtyRemaining: 8,
        unitCostAtTime: 2,
        receivedAt: newReceived,
        storeId: storeB.id,
      },
    ],
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'audit-c2-sale-b',
      qtyChange: -1,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Customer_Out,
      unitCostAtTime: 2,
      realizedLineRevenue: 8,
      timestamp: saleAt,
      storeId: storeB.id,
    },
  });

  const storeBScope = { kind: 'store' as const, storeId: storeB.id, isDefaultStore: false };
  const cogsB = await loadCogsByItem(range, storeBScope);
  const rowB = cogsB.items.find((item) => item.id === product.id);
  assert.equal(rowB?.amount, 2);

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'audit-c2-sale-a',
      qtyChange: -1,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Customer_Out,
      unitCostAtTime: 3,
      realizedLineRevenue: 8,
      timestamp: new Date(saleAt.getTime() + 1000),
      storeId: defaultStoreId,
    },
  });

  const defaultScope = { kind: 'store' as const, storeId: defaultStoreId, isDefaultStore: true };
  const cogsA = await loadCogsByItem(range, defaultScope);
  const rowA = cogsA.items.find((item) => item.id === product.id);
  assert.equal(rowA?.amount, 3);
});

test('all-stores COGS matches default-store and NULL legacy lot pairs', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const range = torontoRange('2033-12-14', '2033-12-14');
  const stamp = `audit-null-lot-${Date.now()}`;
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const productDefaultTx = await prisma.product.create({
    data: {
      name: `NULL lot default tx ${stamp}`,
      department: Department.GROCERY,
      standardCost: 4,
      retailPrice: 9,
      shelfLifeDays: 30,
    },
  });
  const productNullTx = await prisma.product.create({
    data: {
      name: `Default lot null tx ${stamp}`,
      department: Department.GROCERY,
      standardCost: 6,
      retailPrice: 11,
      shelfLifeDays: 30,
    },
  });
  const receivedAt = new Date(range.startUtc.getTime() - 60 * 60 * 1000);
  const saleAt = new Date(range.startUtc.getTime() + 2 * 60 * 60 * 1000);
  t.after(async () => {
    const productIds = [productDefaultTx.id, productNullTx.id];
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: productIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    invalidateStoreStats();
  });

  await prisma.inventoryLot.create({
    data: {
      productId: productDefaultTx.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 10,
      unitCostAtTime: 4.25,
      receivedAt,
      storeId: null,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: productDefaultTx.id,
      staffId: 'audit-null-lot-a',
      qtyChange: -2,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Customer_Out,
      unitCostAtTime: 4.25,
      realizedLineRevenue: 18,
      timestamp: saleAt,
      storeId: defaultStoreId,
    },
  });

  await prisma.inventoryLot.create({
    data: {
      productId: productNullTx.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 10,
      unitCostAtTime: 6.5,
      receivedAt,
      storeId: defaultStoreId,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: productNullTx.id,
      staffId: 'audit-null-lot-b',
      qtyChange: -2,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Customer_Out,
      unitCostAtTime: 6.5,
      realizedLineRevenue: 22,
      timestamp: saleAt,
      storeId: null,
    },
  });

  const [margin, dept, cogs] = await Promise.all([
    loadAdminSalesMargin(range, { kind: 'all' }),
    loadAdminSalesMarginByDepartment(range, { kind: 'all' }),
    loadCogsByItem(range, { kind: 'all' }),
  ]);
  const rowDefaultTx = cogs.items.find((item) => item.id === productDefaultTx.id);
  const rowNullTx = cogs.items.find((item) => item.id === productNullTx.id);
  assert.equal(rowDefaultTx?.amount, 8.5);
  assert.equal(rowNullTx?.amount, 13);
  assert.equal(cogs.total, 21.5);
  assert.equal(dept.reduce((sum, row) => sum + row.cogs, 0), 21.5);
  assert.equal(margin.marginSales, 40);
});

test('Moderate #3: multiply unit cost before rounding for COGS', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const range = torontoRange('2033-09-11', '2033-09-11');
  const stamp = `audit-m3-${Date.now()}`;
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const product = await prisma.product.create({
    data: {
      name: `COGS round ${stamp}`,
      department: Department.GROCERY,
      standardCost: 1.4028,
      retailPrice: 4,
      shelfLifeDays: 30,
    },
  });
  const receivedAt = new Date(range.startUtc.getTime() - 60 * 60 * 1000);
  const saleAt = new Date(range.startUtc.getTime() + 2 * 60 * 60 * 1000);
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 100,
      unitCostAtTime: 1.4028,
      receivedAt,
      storeId: defaultStoreId,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'audit-m3',
      qtyChange: -56,
      transactionType: TransactionType.Sale,
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Customer_Out,
      unitCostAtTime: 1.4028,
      realizedLineRevenue: 200,
      timestamp: saleAt,
      storeId: defaultStoreId,
    },
  });

  const scope = { kind: 'store' as const, storeId: defaultStoreId, isDefaultStore: true };
  const [margin, dept, cogs] = await Promise.all([
    loadAdminSalesMargin(range, scope),
    loadAdminSalesMarginByDepartment(range, scope),
    loadCogsByItem(range, scope),
  ]);
  const cogsRow = cogs.items.find((item) => item.id === product.id);
  assert.equal(cogsRow?.amount, 78.56);
  const deptCogs = dept.reduce((sum, row) => sum + row.cogs, 0);
  assert.equal(deptCogs, 78.56);
  assert.ok(margin.marginPct !== null);
  const impliedCogs = margin.marginSales * (1 - (margin.marginPct ?? 0) / 100);
  assert.equal(Number(impliedCogs.toFixed(2)), 78.56);
});

test('Moderate #4: signed POS refunds reduce net sales and COGS', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const range = torontoRange('2033-10-12', '2033-10-12');
  const stamp = `audit-m4-${Date.now()}`;
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const product = await prisma.product.create({
    data: {
      name: `Refund SKU ${stamp}`,
      department: Department.GROCERY,
      standardCost: 5,
      retailPrice: 50,
      shelfLifeDays: 30,
    },
  });
  const at = new Date(range.startUtc.getTime() + 60 * 60 * 1000);
  const receivedAt = new Date(range.startUtc.getTime() - 60 * 60 * 1000);
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    invalidateStoreStats();
  });

  await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 20,
      unitCostAtTime: 5,
      receivedAt,
      storeId: defaultStoreId,
    },
  });
  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: 'audit-m4-sale',
        qtyChange: -2,
        transactionType: TransactionType.POS_Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 5,
        realizedLineRevenue: 100,
        timestamp: at,
        storeId: defaultStoreId,
      },
      {
        productId: product.id,
        staffId: 'audit-m4-refund',
        qtyChange: 1,
        transactionType: TransactionType.POS_Sale,
        fromLocation: InventoryLocation.Customer_Out,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 5,
        realizedLineRevenue: -50,
        timestamp: new Date(at.getTime() + 1000),
        storeId: defaultStoreId,
      },
    ],
  });

  const scope = { kind: 'store' as const, storeId: defaultStoreId, isDefaultStore: true };
  invalidateStoreStats();
  const [period, margin, dept, net, cogs] = await Promise.all([
    getAdminPeriodFigures(range, { bypassCache: true }, scope),
    loadAdminSalesMargin(range, scope),
    loadAdminSalesMarginByDepartment(range, scope),
    loadNetSalesBreakdown(range, scope),
    loadCogsByItem(range, scope),
  ]);
  assert.equal(period.sales, 50);
  assert.equal(margin.marginSales, 50);
  assert.equal(dept.reduce((sum, row) => sum + row.sales, 0), 50);
  assert.equal(net.totalSales, 50);
  const cogsRow = cogs.items.find((item) => item.id === product.id);
  assert.equal(cogsRow?.amount, 5);
});

test('Moderate #6: all-stores inventory floors per store before summing', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `audit-m6-${Date.now()}`;
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const storeB = await prisma.store.create({
    data: { name: `Neg B ${stamp}`, slug: `neg-b-${stamp}`, timezone: 'America/Toronto' },
  });
  const product = await prisma.product.create({
    data: {
      name: `Shared neg ${stamp}`,
      department: Department.GROCERY,
      standardCost: 2,
      retailPrice: 5,
      shelfLifeDays: 30,
      catalogActive: true,
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
    invalidateStoreStats();
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: 'm6-a',
        qtyChange: 10,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 2,
        timestamp: new Date(),
        storeId: defaultStoreId,
      },
      {
        productId: product.id,
        staffId: 'm6-b',
        qtyChange: -4,
        transactionType: TransactionType.Sale,
        fromLocation: InventoryLocation.Retail_Floor,
        toLocation: InventoryLocation.Customer_Out,
        unitCostAtTime: 2,
        timestamp: new Date(),
        storeId: storeB.id,
      },
    ],
  });

  const scopeA = { kind: 'store' as const, storeId: defaultStoreId, isDefaultStore: true };
  const scopeB = { kind: 'store' as const, storeId: storeB.id, isDefaultStore: false };
  const [levelsA, levelsB, allLevels] = await Promise.all([
    storeScopedStockLevels(scopeA),
    storeScopedStockLevels(scopeB),
    loadInventoryByItem({ kind: 'all' }),
  ]);
  const onA = levelsA.find((row) => row.productId === product.id)?.onHand ?? 0;
  const onB = levelsB.find((row) => row.productId === product.id)?.onHand ?? 0;
  const allRow = allLevels.items.find((item) => item.id === product.id);
  assert.equal(onA, 10);
  assert.equal(onB, -4);
  assert.equal(allRow?.qty, 10);
});

test('Minor #7: scrap bucket count includes estimatedDollars rows', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const range = torontoRange('2033-11-13', '2033-11-13');
  const stamp = `audit-m7-${Date.now()}`;
  const product = await prisma.product.create({
    data: {
      name: `Scrap buckets ${stamp}`,
      department: Department.PRODUCE,
      standardCost: 1,
      shelfLifeDays: 4,
    },
  });
  const at = new Date(range.startUtc.getTime() + 60 * 60 * 1000);
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    invalidateStoreStats();
  });

  const notes = JSON.stringify({ estimatedDollars: 14.5, buckets: 1 });
  await prisma.inventoryTransaction.createMany({
    data: [0, 1].map((i) => ({
      productId: product.id,
      staffId: `audit-m7-${i}`,
      qtyChange: 0,
      transactionType: TransactionType.Waste,
      fromLocation: InventoryLocation.Kitchen_Prep,
      toLocation: InventoryLocation.Waste_Bin,
      unitCostAtTime: 0,
      referenceId: `${VOLUMETRIC_SCRAP_REF_PREFIX}-audit-m7-${stamp}-${i}`,
      notes,
      timestamp: new Date(at.getTime() + i * 1000),
    })),
  });

  invalidateStoreStats();
  const period = await getAdminPeriodFigures(range, { bypassCache: true }, { kind: 'all' });
  assert.equal(period.scrapBuckets, 2);
  assert.equal(period.scrapDollars, 29);
});

test('Minor #8: non-default store without settings returns null scope lookup', { skip: !hasDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }
  const stamp = `audit-m8-${Date.now()}`;
  const storeB = await prisma.store.create({
    data: { name: `No settings ${stamp}`, slug: `no-settings-${stamp}`, timezone: 'America/Toronto' },
  });
  t.after(async () => {
    await prisma.storeSetting.deleteMany({ where: { storeId: storeB.id } });
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
    invalidateStoreSettingCache();
  });

  invalidateStoreSettingCache();
  const scoped = await findLatestStoreSetting({
    kind: 'store',
    storeId: storeB.id,
    isDefaultStore: false,
  });
  assert.equal(scoped, null);
});