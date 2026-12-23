import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '@/lib/db/prisma';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';
import {
  InventoryLocation,
  PosConnectionStatus,
  PosProvider,
  TransactionType,
} from '@prisma/client';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { posConnectorLedgerKey } from '@/lib/domains/pos/idempotency';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import type { PosSale } from '@/lib/domains/pos/types';
import { posStoreIdForAdminRequest } from '@/lib/domains/pos/operationalPosStore';

test('posStoreIdForAdminRequest matches callerStoreId with one store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  if ((await prisma.store.count()) !== 1) {
    t.skip('requires single-store CI baseline');
    return;
  }
  assert.equal(await posStoreIdForAdminRequest(), await callerStoreId(prisma));
});

test('postPosSales stamps Store #2 inventory rows with Store #2 storeId', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const stamp = `pos-store-b-${Date.now()}`;
  const connection = await prisma.posConnection.create({
    data: {
      storeId: storeB.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `POS B ${stamp}`, department: 'GROCERY', retailPrice: 6 },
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
      storeId: storeB.id,
    },
  });
  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({
      where: { key: { startsWith: 'sale:pos:square:' } },
    });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  const saleLine: PosSale = {
    storeId: storeB.id,
    productId: product.id,
    externalItemId: `ext-${stamp}`,
    externalOrderId: `ord-${stamp}`,
    externalLineId: `line-sale-${stamp}`,
    quantity: 1,
    unitLabel: 'each',
    lineRevenueCad: 6,
    soldAt: new Date(),
    isRefund: false,
  };
  const refundLine: PosSale = {
    storeId: storeB.id,
    productId: product.id,
    externalItemId: `ext-${stamp}`,
    externalOrderId: `ord-${stamp}`,
    externalLineId: `line-refund-${stamp}`,
    quantity: 1,
    unitLabel: 'each',
    lineRevenueCad: 6,
    soldAt: new Date(),
    isRefund: true,
  };

  const saleResult = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: storeB.id,
    staffId: 'test-staff',
    sales: [saleLine],
    allowNegativeStock: true,
  });
  assert.equal(saleResult.posted, 1);

  const refundResult = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: storeB.id,
    staffId: 'test-staff',
    sales: [refundLine],
  });
  assert.equal(refundResult.refunds, 1);

  const saleKey = posConnectorLedgerKey({
    provider: 'SQUARE',
    connectionId: connection.id,
    externalOrderId: saleLine.externalOrderId,
    externalLineId: saleLine.externalLineId,
    isRefund: false,
  });
  const refundKey = posConnectorLedgerKey({
    provider: 'SQUARE',
    connectionId: connection.id,
    externalOrderId: refundLine.externalOrderId,
    externalLineId: refundLine.externalLineId,
    isRefund: true,
  });
  const rows = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      transactionType: TransactionType.Sale,
      referenceId: { in: [saleKey, refundKey] },
    },
    select: { storeId: true, referenceId: true },
  });
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.storeId, storeB.id, row.referenceId ?? '');
    assert.notEqual(row.storeId, storeA.id);
  }
});