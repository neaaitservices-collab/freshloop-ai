import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, PosConnectionStatus, PosProvider, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import type { PosSale } from '@/lib/domains/pos/types';
import { squareRefundExternalLineId } from '@/lib/domains/pos/square/lineRevenue';

const hasDb = canRunDbIntegrationTests();

test('sale then refund on the same order line posts both and re-sync is idempotent', { skip: !hasDb }, async (t) => {
  const stamp = `pos-sale-refund-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS sale+refund' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `POS sf ${stamp}`, department: 'GROCERY', retailPrice: 5 },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'seed',
      qtyChange: 10,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
      storeId: store.id,
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const sale: PosSale = {
    storeId: store.id,
    productId: product.id,
    externalItemId: 'ext',
    externalOrderId: 'ord-same',
    externalLineId: 'line-same',
    quantity: 1,
    unitLabel: 'each',
    lineRevenueCad: 5,
    soldAt: new Date(),
    isRefund: false,
  };
  const refund: PosSale = {
    ...sale,
    externalLineId: squareRefundExternalLineId('rf-1', 'line-same'),
    isRefund: true,
  };

  const first = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale, refund],
  });
  assert.equal(first.posted, 1);
  assert.equal(first.refunds, 1);
  assert.equal(first.alreadyPosted, 0);

  const second = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale, refund],
  });
  assert.equal(second.alreadyPosted, 2);
  assert.equal(second.posted, 0);
  assert.equal(second.refunds, 0);

  const importCount = await prisma.posSaleImport.count({ where: { connectionId: connection.id } });
  assert.equal(importCount, 2);
});

test('existing pos_sale_import row is treated as already imported (P2002 race)', { skip: !hasDb }, async (t) => {
  const stamp = `pos-p2002-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS P2002' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `POS p2002 ${stamp}`, department: 'GROCERY', retailPrice: 3 },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'seed',
      qtyChange: 5,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
      storeId: store.id,
    },
  });
  const soldAt = new Date();
  await prisma.posSaleImport.create({
    data: {
      connectionId: connection.id,
      externalOrderId: 'ord-race',
      externalLineId: 'line-race',
      postedAt: soldAt,
    },
  });
  t.after(async () => {
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const sale: PosSale = {
    storeId: store.id,
    productId: product.id,
    externalItemId: 'ext',
    externalOrderId: 'ord-race',
    externalLineId: 'line-race',
    quantity: 1,
    unitLabel: 'each',
    lineRevenueCad: 3,
    soldAt,
    isRefund: false,
  };
  const result = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale],
  });
  assert.equal(result.alreadyPosted, 1);
  assert.equal(result.posted, 0);
  const saleRows = await prisma.inventoryTransaction.count({
    where: { productId: product.id, transactionType: TransactionType.Sale },
  });
  assert.equal(saleRows, 0);
});

test('one failing line does not block other valid lines', { skip: !hasDb }, async (t) => {
  const stamp = `pos-isolate-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS isolate' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const good = await prisma.product.create({
    data: { name: `Good ${stamp}`, department: 'GROCERY', retailPrice: 4 },
  });
  const bad = await prisma.product.create({
    data: { name: `Bad ${stamp}`, department: 'GROCERY', retailPrice: 4 },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: good.id,
      staffId: 'seed',
      qtyChange: 5,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `RCV-good-${stamp}`,
      storeId: store.id,
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: { in: [good.id, bad.id] } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: [good.id, bad.id] } } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: good.id } });
    await prisma.product.delete({ where: { id: bad.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const sales: PosSale[] = [
    {
      storeId: store.id,
      productId: bad.id,
      externalItemId: 'bad',
      externalOrderId: 'ord-bad',
      externalLineId: 'line-bad',
      quantity: 1,
      unitLabel: 'each',
      lineRevenueCad: 4,
      soldAt: new Date(),
      isRefund: false,
    },
    {
      storeId: store.id,
      productId: good.id,
      externalItemId: 'good',
      externalOrderId: 'ord-good',
      externalLineId: 'line-good',
      quantity: 1,
      unitLabel: 'each',
      lineRevenueCad: 4,
      soldAt: new Date(),
      isRefund: false,
    },
  ];

  const result = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales,
  });
  assert.equal(result.posted, 1);
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0]?.message ?? '', /Insufficient stock/i);
  const goodSales = await prisma.inventoryTransaction.count({
    where: { productId: good.id, transactionType: TransactionType.Sale },
  });
  assert.equal(goodSales, 1);
});