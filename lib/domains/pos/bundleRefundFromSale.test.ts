import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  InventoryLocation,
  PosConnectionStatus,
  PosProvider,
  TransactionType,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { updateBundle } from '@/lib/domains/bundles/bundleRecipes';
import {
  BUNDLE_REFUND_CAP_REASON,
  BUNDLE_REFUND_FALLBACK_REASON,
} from '@/lib/domains/pos/bundleRefundFromSale';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import { collectSquareOrderPosSales } from '@/lib/domains/pos/square/returns';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import type { PosSale } from '@/lib/domains/pos/types';

const hasDb = canRunDbIntegrationTests();

async function seedLot(input: {
  productId: string;
  storeId: string;
  qty: number;
  cost: number;
  referenceId: string;
}) {
  const row = await prisma.inventoryTransaction.create({
    data: {
      productId: input.productId,
      staffId: 'seed',
      qtyChange: input.qty,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: input.cost,
      referenceId: input.referenceId,
      storeId: input.storeId,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: input.productId,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: input.qty,
      unitCostAtTime: input.cost,
      receiveReferenceId: input.referenceId,
      receiveTransactionId: row.id,
      storeId: input.storeId,
    },
  });
}

function bundleSale(input: {
  storeId: string;
  bundleId: string;
  orderId: string;
  lineId: string;
  quantity: number;
  revenue: number;
  soldAt: Date;
  isRefund?: boolean;
}): PosSale {
  return {
    storeId: input.storeId,
    productId: null,
    bundleId: input.bundleId,
    externalItemId: 'ext-bundle',
    externalOrderId: input.orderId,
    externalLineId: input.lineId,
    quantity: input.quantity,
    unitLabel: 'each',
    lineRevenueCad: input.revenue,
    soldAt: input.soldAt,
    isRefund: input.isRefund === true,
  };
}

test('recordPosBundleRefund is only called from postOnePosLine', () => {
  const source = readFileSync('lib/domains/pos/postPosSale.ts', 'utf8');
  const calls = source.match(/recordPosBundleRefund\(/g) ?? [];
  assert.equal(calls.length, 2);
  assert.match(source, /await recordPosBundleRefund\(/);
});

test('sell, edit components, refund restores the original parts', { skip: !hasDb }, async (t) => {
  const stamp = `refund-edit-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Refund edit store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const lettuce = await prisma.product.create({
    data: { name: `Lettuce ${stamp}`, department: 'PRODUCE', retailPrice: 2, standardCost: 1.1 },
  });
  const tomato = await prisma.product.create({
    data: { name: `Tomato ${stamp}`, department: 'PRODUCE', retailPrice: 1, standardCost: 0.45 },
  });
  const cucumber = await prisma.product.create({
    data: { name: `Cucumber ${stamp}`, department: 'PRODUCE', retailPrice: 1, standardCost: 0.85 },
  });
  await seedLot({ productId: lettuce.id, storeId: store.id, qty: 10, cost: 1.1, referenceId: `RCV-L-${stamp}` });
  await seedLot({ productId: tomato.id, storeId: store.id, qty: 10, cost: 0.45, referenceId: `RCV-T-${stamp}` });
  await seedLot({ productId: cucumber.id, storeId: store.id, qty: 10, cost: 0.85, referenceId: `RCV-C-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Salad ${stamp}`,
      bundleSku: `SALAD-${stamp}`,
      bundlePrice: 6.99,
      isActive: true,
      items: {
        create: [
          { productId: lettuce.id, quantity: 1 },
          { productId: tomato.id, quantity: 2 },
        ],
      },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.inventoryLot.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.deleteMany({ where: { id: { in: [lettuce.id, tomato.id, cucumber.id] } } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-22T16:00:00.000Z');
  const sale = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-${stamp}`,
        quantity: 1,
        revenue: 6.99,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(sale.posted, 1);
  assert.equal(await getCurrentStock(lettuce.id, InventoryLocation.Retail_Floor), 9);
  assert.equal(await getCurrentStock(tomato.id, InventoryLocation.Retail_Floor), 8);

  await updateBundle(bundle.id, {
    name: bundle.name,
    bundleSku: bundle.bundleSku,
    bundlePrice: bundle.bundlePrice,
    isActive: true,
    components: [{ productId: cucumber.id, quantity: 1 }],
  });

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `refund-${stamp}`,
        quantity: 1,
        revenue: 6.99,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(await getCurrentStock(lettuce.id, InventoryLocation.Retail_Floor), 10);
  assert.equal(await getCurrentStock(tomato.id, InventoryLocation.Retail_Floor), 10);
  assert.equal(await getCurrentStock(cucumber.id, InventoryLocation.Retail_Floor), 10);

  const refundRows = await prisma.inventoryTransaction.findMany({
    where: {
      productId: { in: [lettuce.id, tomato.id] },
      transactionType: TransactionType.Sale,
      qtyChange: { gt: 0 },
    },
    select: { productId: true, unitCostAtTime: true, storeId: true },
  });
  assert.equal(refundRows.find((row) => row.productId === lettuce.id)?.unitCostAtTime, 1.1);
  assert.equal(refundRows.find((row) => row.productId === tomato.id)?.unitCostAtTime, 0.45);
  assert.equal(refundRows.every((row) => row.storeId === store.id), true);
});

test('partial refund after an edit is prorated from the original sale', { skip: !hasDb }, async (t) => {
  const stamp = `refund-partial-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Partial edit store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  const cream = await prisma.product.create({
    data: { name: `Cream ${stamp}`, department: 'DAIRY', retailPrice: 4, standardCost: 2 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 10, cost: 1.25, referenceId: `RCV-B-${stamp}` });
  await seedLot({ productId: cream.id, storeId: store.id, qty: 10, cost: 2.5, referenceId: `RCV-C-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Partial ${stamp}`,
      bundleSku: `PART-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: berry.id, quantity: 2 }] },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({
      where: { productId: { in: [berry.id, cream.id] } },
    });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: [berry.id, cream.id] } } });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [berry.id, cream.id] } },
    });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.deleteMany({ where: { id: { in: [berry.id, cream.id] } } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-22T17:00:00.000Z');
  const sale = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-${stamp}`,
        quantity: 2,
        revenue: 10,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(sale.posted, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 6);

  await updateBundle(bundle.id, {
    name: bundle.name,
    bundleSku: bundle.bundleSku,
    bundlePrice: bundle.bundlePrice,
    isActive: true,
    components: [{ productId: cream.id, quantity: 1 }],
  });

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `refund-${stamp}`,
        quantity: 1,
        revenue: 5,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 8);
  assert.equal(await getCurrentStock(cream.id, InventoryLocation.Retail_Floor), 10);
});

test('repeat bundle refund after an edit is idempotent', { skip: !hasDb }, async (t) => {
  const stamp = `refund-idem-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Idempotent refund store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry idem ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 10, cost: 1.25, referenceId: `RCV-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Idem ${stamp}`,
      bundleSku: `IDEM-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: berry.id, quantity: 2 }] },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: berry.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.delete({ where: { id: berry.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-22T18:00:00.000Z');
  await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  await updateBundle(bundle.id, {
    name: bundle.name,
    bundleSku: bundle.bundleSku,
    bundlePrice: bundle.bundlePrice,
    isActive: true,
    components: [{ productId: berry.id, quantity: 1 }],
  });
  const refundSale = bundleSale({
    storeId: store.id,
    bundleId: bundle.id,
    orderId: `ord-${stamp}`,
    lineId: `refund-${stamp}`,
    quantity: 1,
    revenue: 9,
    soldAt,
    isRefund: true,
  });
  const first = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [refundSale],
  });
  assert.equal(first.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 10);
  const second = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [refundSale],
  });
  assert.equal(second.alreadyPosted, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 10);
});

test('refund fallback uses current components and records the reason', { skip: !hasDb }, async (t) => {
  const stamp = `refund-fallback-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Fallback refund store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry fallback ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 10, cost: 1.25, referenceId: `RCV-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Fallback ${stamp}`,
      bundleSku: `FALL-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: berry.id, quantity: 2 }] },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: berry.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.delete({ where: { id: berry.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-missing-${stamp}`,
        lineId: `refund-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt: new Date('2026-12-22T19:00:00.000Z'),
        isRefund: true,
      }),
    ],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 12);
  const row = await prisma.inventoryTransaction.findFirst({
    where: { productId: berry.id, qtyChange: { gt: 0 }, transactionType: TransactionType.Sale },
    select: { notes: true },
  });
  assert.match(row?.notes ?? '', new RegExp(BUNDLE_REFUND_FALLBACK_REASON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('real Square refund line ids restore the original sale parts', { skip: !hasDb }, async (t) => {
  const stamp = `refund-square-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Square refund store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const lettuce = await prisma.product.create({
    data: { name: `Lettuce sq ${stamp}`, department: 'PRODUCE', retailPrice: 2, standardCost: 1.1 },
  });
  const tomato = await prisma.product.create({
    data: { name: `Tomato sq ${stamp}`, department: 'PRODUCE', retailPrice: 1, standardCost: 0.45 },
  });
  const cucumber = await prisma.product.create({
    data: { name: `Cucumber sq ${stamp}`, department: 'PRODUCE', retailPrice: 1, standardCost: 0.85 },
  });
  await seedLot({ productId: lettuce.id, storeId: store.id, qty: 10, cost: 1.1, referenceId: `RCV-L-${stamp}` });
  await seedLot({ productId: tomato.id, storeId: store.id, qty: 10, cost: 0.45, referenceId: `RCV-T-${stamp}` });
  await seedLot({ productId: cucumber.id, storeId: store.id, qty: 10, cost: 0.85, referenceId: `RCV-C-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Square salad ${stamp}`,
      bundleSku: `SQSALAD-${stamp}`,
      bundlePrice: 6.99,
      isActive: true,
      items: {
        create: [
          { productId: lettuce.id, quantity: 1 },
          { productId: tomato.id, quantity: 2 },
        ],
      },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.inventoryLot.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.deleteMany({ where: { id: { in: [lettuce.id, tomato.id, cucumber.id] } } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-23T12:00:00.000Z');
  const sale = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `sale-line-${stamp}`,
        quantity: 1,
        revenue: 6.99,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(sale.posted, 1);
  await updateBundle(bundle.id, {
    name: bundle.name,
    bundleSku: bundle.bundleSku,
    bundlePrice: bundle.bundlePrice,
    isActive: true,
    components: [{ productId: cucumber.id, quantity: 1 }],
  });

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `refund:return-${stamp}:return-line-${stamp}`,
        quantity: 1,
        revenue: 6.99,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(refund.failed.length, 0);
  assert.equal(await getCurrentStock(lettuce.id, InventoryLocation.Retail_Floor), 10);
  assert.equal(await getCurrentStock(tomato.id, InventoryLocation.Retail_Floor), 10);
  assert.equal(await getCurrentStock(cucumber.id, InventoryLocation.Retail_Floor), 10);
});

test('two sale lines of the same bundle restore only the matching order line', { skip: !hasDb }, async (t) => {
  const stamp = `refund-lines-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Two line store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry lines ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 20, cost: 1.25, referenceId: `RCV-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Lines ${stamp}`,
      bundleSku: `LINES-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: berry.id, quantity: 2 }] },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: berry.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.delete({ where: { id: berry.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-23T13:00:00.000Z');
  const posted = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-a-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-b-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(posted.posted, 2);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 16);

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `refund:ret-${stamp}:line-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 18);
});

test('separate Square return order restores the original sale parts', { skip: !hasDb }, async (t) => {
  const stamp = `refund-return-order-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Return order store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const lettuce = await prisma.product.create({
    data: { name: `Lettuce ret ${stamp}`, department: 'PRODUCE', retailPrice: 2, standardCost: 1.1 },
  });
  const tomato = await prisma.product.create({
    data: { name: `Tomato ret ${stamp}`, department: 'PRODUCE', retailPrice: 1, standardCost: 0.45 },
  });
  const cucumber = await prisma.product.create({
    data: { name: `Cucumber ret ${stamp}`, department: 'PRODUCE', retailPrice: 1, standardCost: 0.85 },
  });
  await seedLot({ productId: lettuce.id, storeId: store.id, qty: 10, cost: 1.1, referenceId: `RCV-L-${stamp}` });
  await seedLot({ productId: tomato.id, storeId: store.id, qty: 10, cost: 0.45, referenceId: `RCV-T-${stamp}` });
  await seedLot({ productId: cucumber.id, storeId: store.id, qty: 10, cost: 0.85, referenceId: `RCV-C-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Return salad ${stamp}`,
      bundleSku: `RETSALAD-${stamp}`,
      bundlePrice: 6.99,
      isActive: true,
      items: {
        create: [
          { productId: lettuce.id, quantity: 1 },
          { productId: tomato.id, quantity: 2 },
        ],
      },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.inventoryLot.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.inventoryTransaction.deleteMany({
      where: { productId: { in: [lettuce.id, tomato.id, cucumber.id] } },
    });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.deleteMany({ where: { id: { in: [lettuce.id, tomato.id, cucumber.id] } } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-24T12:00:00.000Z');
  const saleOrderId = `sale-ord-${stamp}`;
  const saleLineId = `sale-line-${stamp}`;
  const sale = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: saleOrderId,
        lineId: saleLineId,
        quantity: 1,
        revenue: 6.99,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(sale.posted, 1);
  await updateBundle(bundle.id, {
    name: bundle.name,
    bundleSku: bundle.bundleSku,
    bundlePrice: bundle.bundlePrice,
    isActive: true,
    components: [{ productId: cucumber.id, quantity: 1 }],
  });

  const mapped = await collectSquareOrderPosSales({
    storeId: store.id,
    order: {
      id: `return-ord-${stamp}`,
      updated_at: '2026-12-24T15:00:00.000Z',
      returns: [
        {
          uid: `ret-${stamp}`,
          source_order_id: saleOrderId,
          created_at: '2026-12-24T15:00:00.000Z',
          return_line_items: [
            {
              uid: `ret-line-${stamp}`,
              source_line_item_uid: saleLineId,
              catalog_object_id: 'ext-bundle',
              quantity: '1',
              total_money: { amount: 699 },
            },
          ],
        },
      ],
    },
    resolveProduct: async () => null,
  });
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0]?.externalOrderId, `return-ord-${stamp}`);
  assert.equal(mapped[0]?.sourceOrderId, saleOrderId);
  assert.equal(mapped[0]?.sourceLineUid, saleLineId);

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [{ ...mapped[0]!, bundleId: bundle.id, productId: null }],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(refund.failed.length, 0);
  assert.equal(await getCurrentStock(lettuce.id, InventoryLocation.Retail_Floor), 10);
  assert.equal(await getCurrentStock(tomato.id, InventoryLocation.Retail_Floor), 10);
  assert.equal(await getCurrentStock(cucumber.id, InventoryLocation.Retail_Floor), 10);

  const imported = await prisma.posSaleImport.findUnique({
    where: {
      connectionId_externalOrderId_externalLineId: {
        connectionId: connection.id,
        externalOrderId: `return-ord-${stamp}`,
        externalLineId: `refund:ret-${stamp}:ret-line-${stamp}`,
      },
    },
  });
  assert.ok(imported);
});

test('unrelated refund on another order does not reduce a valid refund', { skip: !hasDb }, async (t) => {
  const stamp = `refund-unrelated-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Unrelated refund store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry unrelated ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 20, cost: 1.25, referenceId: `RCV-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Unrelated ${stamp}`,
      bundleSku: `UNREL-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: berry.id, quantity: 2 }] },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: berry.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.delete({ where: { id: berry.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-24T13:00:00.000Z');
  const posted = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-a-${stamp}`,
        lineId: `line-a-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-b-${stamp}`,
        lineId: `line-b-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(posted.posted, 2);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 16);

  const otherRefund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-b-${stamp}`,
        lineId: `refund-b-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(otherRefund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 18);

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-a-${stamp}`,
        lineId: `refund-a-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 20);
});

test('over-refund beyond the sold qty is capped with a visible reason', { skip: !hasDb }, async (t) => {
  const stamp = `refund-cap-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Cap refund store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry cap ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 10, cost: 1.25, referenceId: `RCV-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Cap ${stamp}`,
      bundleSku: `CAP-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: berry.id, quantity: 2 }] },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: berry.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.delete({ where: { id: berry.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-24T14:00:00.000Z');
  await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  const firstRefund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `refund-1-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(firstRefund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 10);

  const overRefund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `refund-2-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(overRefund.refunds, 1);
  assert.equal(overRefund.failed.length, 0);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 10);

  const capRow = await prisma.inventoryTransaction.findFirst({
    where: {
      productId: berry.id,
      transactionType: TransactionType.Sale,
      notes: { contains: BUNDLE_REFUND_CAP_REASON },
    },
    select: { qtyChange: true, realizedLineRevenue: true, notes: true },
  });
  assert.ok(capRow);
  assert.equal(capRow?.qtyChange, 0);
  assert.equal(capRow?.realizedLineRevenue, -9);
});

test('refund spanning two bundle lines restores every line', { skip: !hasDb }, async (t) => {
  const stamp = `refund-span-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Span refund store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry span ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 20, cost: 1.25, referenceId: `RCV-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Span ${stamp}`,
      bundleSku: `SPAN-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: berry.id, quantity: 2 }] },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: berry.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: berry.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.delete({ where: { id: berry.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-24T15:00:00.000Z');
  const posted = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-a-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `line-b-${stamp}`,
        quantity: 1,
        revenue: 9,
        soldAt,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(posted.posted, 2);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 16);

  const refund = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      bundleSale({
        storeId: store.id,
        bundleId: bundle.id,
        orderId: `ord-${stamp}`,
        lineId: `refund-span-${stamp}`,
        quantity: 2,
        revenue: 18,
        soldAt,
        isRefund: true,
      }),
    ],
  });
  assert.equal(refund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 20);
});
