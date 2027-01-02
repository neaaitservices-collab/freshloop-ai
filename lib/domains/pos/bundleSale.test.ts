import assert from 'node:assert/strict';
import test from 'node:test';
import {
  InventoryLocation,
  PosConnectionStatus,
  PosProvider,
  TransactionType,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { executeBundleSale, getCurrentStock } from '@/lib/domains/inventory/ledger';
import { approvePosItemMatch } from '@/lib/domains/pos/approvePosMatch';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import {
  isMissingPosItemMatchBundleColumn,
  readPosItemMatchLink,
} from '@/lib/domains/pos/posItemMatchBundle';
import { posItemMatchBodySchema } from '@/lib/security/schemas/posConnector';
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

test('match input rejects both or neither productId and bundleId', () => {
  assert.equal(posItemMatchBodySchema.safeParse({ matchId: 'm1' }).success, false);
  assert.equal(
    posItemMatchBodySchema.safeParse({ matchId: 'm1', productId: 'p1', bundleId: 'b1' }).success,
    false
  );
  assert.equal(posItemMatchBodySchema.safeParse({ matchId: 'm1', productId: 'p1' }).success, true);
  assert.equal(posItemMatchBodySchema.safeParse({ matchId: 'm1', bundleId: 'b1' }).success, true);
});

test('P2022 on pos_item_matches.bundle_id is treated as a pending FreshLoop migration', () => {
  assert.equal(isMissingPosItemMatchBundleColumn({ code: 'P2022' }), true);
  assert.equal(isMissingPosItemMatchBundleColumn({ code: 'P2002' }), false);
});

test('bundle match approval rejects both, neither, inactive, and cross-store links', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-match-${Date.now()}`;
  const storeA = await prisma.store.create({ data: { slug: `${stamp}-a`, name: 'Store A' } });
  const storeB = await prisma.store.create({ data: { slug: `${stamp}-b`, name: 'Store B' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: storeA.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const product = await prisma.product.create({
    data: { name: `Comp ${stamp}`, department: 'PRODUCE', retailPrice: 4, catalogActive: true },
  });
  const active = await prisma.bundle.create({
    data: {
      name: `Active ${stamp}`,
      bundleSku: `SKU-${stamp}`,
      bundlePrice: 9,
      isActive: true,
      items: { create: [{ productId: product.id, quantity: 1 }] },
    },
  });
  const inactive = await prisma.bundle.create({
    data: {
      name: `Inactive ${stamp}`,
      bundleSku: `SKU-OFF-${stamp}`,
      bundlePrice: 9,
      isActive: false,
      items: { create: [{ productId: product.id, quantity: 1 }] },
    },
  });
  const match = await prisma.posItemMatch.create({
    data: {
      connectionId: connection.id,
      externalItemId: `ext-${stamp}`,
      externalName: 'Square bundle',
      productId: null,
    },
  });
  t.after(async () => {
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: { in: [active.id, inactive.id] } } });
    await prisma.bundle.deleteMany({ where: { id: { in: [active.id, inactive.id] } } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.deleteMany({ where: { id: { in: [storeA.id, storeB.id] } } });
  });

  await assert.rejects(
    () =>
      approvePosItemMatch({
        matchId: match.id,
        connectionId: connection.id,
        storeId: storeA.id,
      }),
    /exactly one/
  );
  await assert.rejects(
    () =>
      approvePosItemMatch({
        matchId: match.id,
        connectionId: connection.id,
        productId: product.id,
        bundleId: active.id,
        storeId: storeA.id,
      }),
    /exactly one/
  );
  await assert.rejects(
    () =>
      approvePosItemMatch({
        matchId: match.id,
        connectionId: connection.id,
        bundleId: inactive.id,
        storeId: storeA.id,
      }),
    /inactive/
  );
  await assert.rejects(
    () =>
      approvePosItemMatch({
        matchId: match.id,
        connectionId: connection.id,
        bundleId: active.id,
        storeId: storeB.id,
      }),
    /another store/
  );

  await approvePosItemMatch({
    matchId: match.id,
    connectionId: connection.id,
    bundleId: active.id,
    storeId: storeA.id,
  });
  const saved = await prisma.posItemMatch.findUnique({
    where: { id: match.id },
    select: { productId: true, bundleId: true },
  });
  assert.equal(saved?.bundleId, active.id);
  assert.equal(saved?.productId, null);
});

test('Square bundle sale deducts components at lot cost, charged revenue, and soldAt', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-sale-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Bundle sale store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const berry = await prisma.product.create({
    data: { name: `Berry ${stamp}`, department: 'PRODUCE', retailPrice: 3, standardCost: 1 },
  });
  const cream = await prisma.product.create({
    data: { name: `Cream ${stamp}`, department: 'DAIRY', retailPrice: 5, standardCost: 2 },
  });
  await seedLot({ productId: berry.id, storeId: store.id, qty: 20, cost: 1.25, referenceId: `RCV-B-${stamp}` });
  await seedLot({ productId: cream.id, storeId: store.id, qty: 20, cost: 2.5, referenceId: `RCV-C-${stamp}` });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Parfait ${stamp}`,
      bundleSku: `PARFAIT-${stamp}`,
      bundlePrice: 14.99,
      isActive: true,
      items: {
        create: [
          { productId: berry.id, quantity: 2 },
          { productId: cream.id, quantity: 1 },
        ],
      },
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({
      where: { productId: { in: [berry.id, cream.id] } },
    });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: [berry.id, cream.id] } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: [berry.id, cream.id] } } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.deleteMany({ where: { id: { in: [berry.id, cream.id] } } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const soldAt = new Date('2026-12-15T18:30:00.000Z');
  const sale = bundleSale({
    storeId: store.id,
    bundleId: bundle.id,
    orderId: `ord-${stamp}`,
    lineId: `line-${stamp}`,
    quantity: 2,
    revenue: 11.5,
    soldAt,
  });
  const first = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale],
    allowNegativeStock: true,
  });
  assert.equal(first.posted, 1);
  assert.equal(first.failed.length, 0);

  const berryStock = await getCurrentStock(berry.id, InventoryLocation.Retail_Floor);
  const creamStock = await getCurrentStock(cream.id, InventoryLocation.Retail_Floor);
  assert.equal(berryStock, 16);
  assert.equal(creamStock, 18);

  const rows = await prisma.inventoryTransaction.findMany({
    where: { productId: { in: [berry.id, cream.id] }, transactionType: TransactionType.POS_Sale },
    select: {
      productId: true,
      qtyChange: true,
      unitCostAtTime: true,
      realizedLineRevenue: true,
      timestamp: true,
      storeId: true,
    },
  });
  assert.equal(rows.length, 2);
  const berryRow = rows.find((row) => row.productId === berry.id);
  const creamRow = rows.find((row) => row.productId === cream.id);
  assert.equal(berryRow?.qtyChange, -4);
  assert.equal(creamRow?.qtyChange, -2);
  assert.equal(berryRow?.unitCostAtTime, 1.25);
  assert.equal(creamRow?.unitCostAtTime, 2.5);
  assert.equal(berryRow?.storeId, store.id);
  assert.equal(creamRow?.storeId, store.id);
  const revenue = Number(
    ((berryRow?.realizedLineRevenue ?? 0) + (creamRow?.realizedLineRevenue ?? 0)).toFixed(2)
  );
  assert.equal(revenue, 11.5);
  assert.notEqual(revenue, 29.98);
  assert.equal(berryRow?.timestamp.toISOString(), soldAt.toISOString());
  assert.equal(creamRow?.timestamp.toISOString(), soldAt.toISOString());

  const second = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale],
    allowNegativeStock: true,
  });
  assert.equal(second.alreadyPosted, 1);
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
        lineId: `refund-${stamp}`,
        quantity: 2,
        revenue: 11.5,
        soldAt,
        isRefund: true,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(refund.refunds, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 20);
  assert.equal(await getCurrentStock(cream.id, InventoryLocation.Retail_Floor), 20);

  const refundAgain = await postPosSales({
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
        quantity: 2,
        revenue: 11.5,
        soldAt,
        isRefund: true,
      }),
    ],
    allowNegativeStock: true,
  });
  assert.equal(refundAgain.alreadyPosted, 1);
  assert.equal(await getCurrentStock(berry.id, InventoryLocation.Retail_Floor), 20);
});

test('product-matched Square lines still post through recordProductSale', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-product-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'Product line store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const product = await prisma.product.create({
    data: { name: `Loose ${stamp}`, department: 'GROCERY', retailPrice: 4 },
  });
  await seedLot({
    productId: product.id,
    storeId: store.id,
    qty: 10,
    cost: 1,
    referenceId: `RCV-${stamp}`,
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const result = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [
      {
        storeId: store.id,
        productId: product.id,
        externalItemId: 'ext-product',
        externalOrderId: `ord-${stamp}`,
        externalLineId: `line-${stamp}`,
        quantity: 1,
        unitLabel: 'each',
        lineRevenueCad: 4,
        soldAt: new Date('2026-12-16T12:00:00.000Z'),
        isRefund: false,
      },
    ],
    allowNegativeStock: true,
  });
  assert.equal(result.posted, 1);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 9);
  const row = await prisma.inventoryTransaction.findFirst({
    where: { productId: product.id, transactionType: TransactionType.Sale },
    select: { realizedLineRevenue: true },
  });
  assert.equal(row?.realizedLineRevenue, 4);
});

test('executeBundleSale without options keeps list price revenue', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-default-${Date.now()}`;
  const product = await prisma.product.create({
    data: { name: `Default ${stamp}`, department: 'PRODUCE', retailPrice: 6, standardCost: 2 },
  });
  const store = await prisma.store.findFirst({ select: { id: true } });
  await seedLot({
    productId: product.id,
    storeId: store?.id ?? 'missing',
    qty: 5,
    cost: 2,
    referenceId: `RCV-${stamp}`,
  });
  const bundle = await prisma.bundle.create({
    data: {
      name: `Default bundle ${stamp}`,
      bundleSku: `DEF-${stamp}`,
      bundlePrice: 8.5,
      isActive: true,
      items: { create: [{ productId: product.id, quantity: 1 }] },
    },
  });
  t.after(async () => {
    await prisma.inventoryLotConsumption.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.bundleItem.deleteMany({ where: { bundleId: bundle.id } });
    await prisma.bundle.delete({ where: { id: bundle.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  const result = await executeBundleSale(bundle.bundleSku, `DEF-REF-${stamp}`, {
    staffId: 'test-staff',
    quantitySold: 1,
    allowNegativeStock: true,
  });
  assert.equal(result.bundleGrossRevenue, 8.5);
  assert.equal(result.quantitySold, 1);
});

test('readPosItemMatchLink falls back when bundle_id is missing', { skip: !hasDb }, async (t) => {
  const stamp = `bundle-p2022-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'P2022 store' } });
  const connection = await prisma.posConnection.create({
    data: { storeId: store.id, provider: PosProvider.SQUARE, status: PosConnectionStatus.CONNECTED },
  });
  const product = await prisma.product.create({
    data: { name: `P2022 ${stamp}`, department: 'GROCERY', retailPrice: 2 },
  });
  await prisma.posItemMatch.create({
    data: {
      connectionId: connection.id,
      externalItemId: `ext-${stamp}`,
      productId: product.id,
    },
  });
  t.after(async () => {
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const link = await readPosItemMatchLink(prisma, {
    connectionId: connection.id,
    externalItemId: `ext-${stamp}`,
  });
  assert.equal(link?.productId, product.id);
  assert.equal(link?.bundleId, null);

  const db = {
    posItemMatch: {
      findUnique: async (args: { select: { productId?: boolean; bundleId?: boolean } }) => {
        if (args.select.bundleId) {
          const error = Object.assign(new Error('column bundle_id does not exist'), { code: 'P2022' });
          throw error;
        }
        return { productId: product.id };
      },
    },
  };
  const fallback = await readPosItemMatchLink(db as unknown as typeof prisma, {
    connectionId: connection.id,
    externalItemId: `ext-${stamp}`,
  });
  assert.equal(fallback?.productId, product.id);
  assert.equal(fallback?.bundleId, null);
});
