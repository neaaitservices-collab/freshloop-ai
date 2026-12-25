import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, PosConnectionStatus, PosProvider, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { recordProductSale } from '@/lib/domains/inventory/recordSale';
import { posConnectorLedgerKey } from '@/lib/domains/pos/idempotency';
import { netRecognizedRevenue, postPosSales } from '@/lib/domains/pos/postPosSale';
import type { PosSale } from '@/lib/domains/pos/types';

const hasDb = canRunDbIntegrationTests();

test('unmatched POS lines are not posted', { skip: !hasDb }, async (t) => {
  const stamp = `pos-unmatched-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS test store' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `POS item ${stamp}`, department: 'GROCERY', retailPrice: 5 },
  });
  t.after(async () => {
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const sale: PosSale = {
    storeId: store.id,
    productId: null,
    externalItemId: 'ext-1',
    externalOrderId: 'ord-1',
    externalLineId: 'line-1',
    quantity: 1,
    unitLabel: 'each',
    lineRevenueCad: 5,
    soldAt: new Date(),
    isRefund: false,
  };
  const result = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale],
  });
  assert.equal(result.posted, 0);
  assert.equal(result.skippedUnmatched, 1);
  const imports = await prisma.posSaleImport.count({ where: { connectionId: connection.id } });
  assert.equal(imports, 0);
});

test('POS re-sync is idempotent', { skip: !hasDb }, async (t) => {
  const stamp = `pos-idem-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS idem store' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `POS matched ${stamp}`, department: 'GROCERY', retailPrice: 4, barcode: `bc-${stamp}` },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'seed',
      qtyChange: 20,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
      storeId: store.id,
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({
      where: { key: { startsWith: 'sale:pos:square:' } },
    });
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
    externalItemId: 'ext-2',
    externalOrderId: 'ord-2',
    externalLineId: 'line-2',
    quantity: 1,
    unitLabel: 'each',
    lineRevenueCad: 4,
    soldAt: new Date(),
    isRefund: false,
  };
  const first = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale],
  });
  const second = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [sale],
  });
  assert.equal(first.posted, 1);
  assert.equal(second.alreadyPosted, 1);
  const saleRows = await prisma.inventoryTransaction.count({
    where: {
      productId: product.id,
      transactionType: TransactionType.Sale,
      referenceId: posConnectorLedgerKey({
        provider: 'SQUARE',
        connectionId: connection.id,
        externalOrderId: sale.externalOrderId,
        externalLineId: sale.externalLineId,
        isRefund: false,
      }),
    },
  });
  assert.equal(saleRows, 1);
});

test('refund reversal balances inventory and recorded revenue', { skip: !hasDb }, async (t) => {
  const stamp = `pos-refund-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS refund store' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `POS refund ${stamp}`, department: 'GROCERY', retailPrice: 8 },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'seed',
      qtyChange: 10,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 2,
      referenceId: `RCV-${stamp}`,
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

  const before = await getCurrentStock(product.id, InventoryLocation.Retail_Floor);
  await recordProductSale({
    productId: product.id,
    quantity: 2,
    staffId: 'test-staff',
    lineRevenue: 16,
  });
  const afterSale = await getCurrentStock(product.id, InventoryLocation.Retail_Floor);
  assert.equal(afterSale, before - 2);

  const refund: PosSale = {
    storeId: store.id,
    productId: product.id,
    externalItemId: 'ext-r',
    externalOrderId: 'ord-r',
    externalLineId: 'line-r',
    quantity: 2,
    unitLabel: 'each',
    lineRevenueCad: 16,
    soldAt: new Date(),
    isRefund: true,
  };
  await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [refund],
  });
  const afterRefund = await getCurrentStock(product.id, InventoryLocation.Retail_Floor);
  assert.equal(afterRefund, before);

  const lines = await prisma.inventoryTransaction.findMany({
    where: { productId: product.id, transactionType: TransactionType.Sale },
    select: { qtyChange: true, transactionType: true, realizedLineRevenue: true },
  });
  assert.equal(netRecognizedRevenue(lines), 0);
});