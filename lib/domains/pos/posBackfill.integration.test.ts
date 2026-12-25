import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, PosConnectionStatus, PosProvider, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { upsertUnmatchedItem } from '@/lib/domains/pos/autoMatch';
import { posConnectorLedgerKey } from '@/lib/domains/pos/idempotency';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';
import type { PosAdapter } from '@/lib/domains/pos/adapter';
import type { PosSale } from '@/lib/domains/pos/types';
import { saveSquareTokens } from '@/lib/domains/pos/connections';

const hasDb = canRunDbIntegrationTests();

function saleRow(input: {
  storeId: string;
  connectionId: string;
  productId: string | null;
  externalItemId: string;
  orderId: string;
  lineId: string;
  externalItemName?: string;
}): PosSale {
  return {
    storeId: input.storeId,
    productId: input.productId,
    externalItemId: input.externalItemId,
    externalOrderId: input.orderId,
    externalLineId: input.lineId,
    quantity: 2,
    unitLabel: 'each',
    lineRevenueCad: 6,
    soldAt: new Date('2026-06-01T15:00:00Z'),
    isRefund: false,
    ...(input.externalItemName ? { externalItemName: input.externalItemName } : {}),
  };
}

test('matched backfill posts a previously skipped unmatched sale idempotently', { skip: !hasDb }, async (t) => {
  const stamp = `pos-backfill-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS backfill' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `Avocado ${stamp}`, department: 'PRODUCE', retailPrice: 3 },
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
  const externalItemId = `ext-avocado-${stamp}`;
  const orderId = `ord-${stamp}`;
  const lineId = `line-${stamp}`;

  t.after(async () => {
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const unmatched = saleRow({
    storeId: store.id,
    connectionId: connection.id,
    productId: null,
    externalItemId,
    orderId,
    lineId,
    externalItemName: 'avocado',
  });
  const first = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [unmatched],
  });
  assert.equal(first.skippedUnmatched, 1);
  assert.equal(first.posted, 0);
  assert.equal(await prisma.posSaleImport.count({ where: { connectionId: connection.id } }), 0);

  await prisma.posItemMatch.upsert({
    where: {
      connectionId_externalItemId: { connectionId: connection.id, externalItemId },
    },
    create: {
      connectionId: connection.id,
      externalItemId,
      externalName: 'avocado',
      externalSku: null,
      productId: product.id,
    },
    update: { productId: product.id },
  });

  const matched = saleRow({
    storeId: store.id,
    connectionId: connection.id,
    productId: product.id,
    externalItemId,
    orderId,
    lineId,
    externalItemName: 'avocado',
  });
  const second = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [matched],
  });
  assert.equal(second.posted, 1);
  const stockAfterPost = await getCurrentStock(product.id, InventoryLocation.Retail_Floor);
  assert.equal(stockAfterPost, 8);

  const third = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: store.id,
    staffId: 'test-staff',
    sales: [matched],
  });
  assert.equal(third.alreadyPosted, 1);
  const ledgerKey = posConnectorLedgerKey({
    provider: PosProvider.SQUARE,
    connectionId: connection.id,
    externalOrderId: orderId,
    externalLineId: lineId,
    isRefund: false,
  });
  assert.equal(
    await prisma.ledgerIdempotencyKey.count({ where: { key: ledgerKey } }),
    1
  );
});

test('parallel duplicate POS posting creates one sale import row', { skip: !hasDb }, async (t) => {
  const stamp = `pos-par-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS parallel' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const product = await prisma.product.create({
    data: { name: `POS par ${stamp}`, department: 'GROCERY', retailPrice: 2 },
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

  const line = saleRow({
    storeId: store.id,
    connectionId: connection.id,
    productId: product.id,
    externalItemId: `ext-${stamp}`,
    orderId: `ord-${stamp}`,
    lineId: `line-${stamp}`,
  });
  const ledgerKey = posConnectorLedgerKey({
    provider: PosProvider.SQUARE,
    connectionId: connection.id,
    externalOrderId: line.externalOrderId,
    externalLineId: line.externalLineId,
    isRefund: false,
  });

  const [a, b] = await Promise.all([
    postPosSales({
      connectionId: connection.id,
      provider: PosProvider.SQUARE,
      storeId: store.id,
      staffId: 'test-staff',
      sales: [line],
    }),
    postPosSales({
      connectionId: connection.id,
      provider: PosProvider.SQUARE,
      storeId: store.id,
      staffId: 'test-staff',
      sales: [line],
    }),
  ]);
  assert.equal(a.posted + b.posted + a.alreadyPosted + b.alreadyPosted, 1);
  assert.equal(await prisma.posSaleImport.count({ where: { connectionId: connection.id } }), 1);
  assert.equal(
    await prisma.inventoryTransaction.count({
      where: { productId: product.id, referenceId: ledgerKey },
    }),
    1
  );
});

test('upsertUnmatchedItem keeps readable avocado name when later called with id', { skip: !hasDb }, async (t) => {
  const stamp = `pos-name-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'POS names' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
    },
  });
  const externalItemId = `TRIUSNL5BYK5QPWOC4N44K3L-${stamp}`;
  t.after(async () => {
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  await prisma.$transaction(async (db) => {
    await upsertUnmatchedItem(db, {
      connectionId: connection.id,
      externalItemId,
      name: 'avocado',
      sku: null,
      productId: null,
    });
  });
  await prisma.$transaction(async (db) => {
    await upsertUnmatchedItem(db, {
      connectionId: connection.id,
      externalItemId,
      name: externalItemId,
      sku: null,
      productId: null,
    });
  });
  const row = await prisma.posItemMatch.findUnique({
    where: {
      connectionId_externalItemId: { connectionId: connection.id, externalItemId },
    },
  });
  assert.equal(row?.externalName, 'avocado');

  await prisma.posItemMatch.update({
    where: {
      connectionId_externalItemId: { connectionId: connection.id, externalItemId },
    },
    data: { externalName: externalItemId },
  });
  await prisma.$transaction(async (db) => {
    await upsertUnmatchedItem(db, {
      connectionId: connection.id,
      externalItemId,
      name: 'avocado',
      sku: null,
      productId: null,
    });
  });
  const repaired = await prisma.posItemMatch.findUnique({
    where: {
      connectionId_externalItemId: { connectionId: connection.id, externalItemId },
    },
  });
  assert.equal(repaired?.externalName, 'avocado');
});

test('syncSquareConnectionForStore backfills past cursor with adapterOverride', { skip: !hasDb }, async (t) => {
  const prevKey = process.env.POS_TOKEN_ENCRYPTION_KEY;
  if (!prevKey?.trim()) {
    process.env.POS_TOKEN_ENCRYPTION_KEY = 'test-pos-key-for-round-trip-32b!!';
  }

  const stamp = `pos-sync-backfill-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'sync backfill' } });
  await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.DISCONNECTED,
    },
  });
  await saveSquareTokens({
    storeId: store.id,
    accessToken: 'fake-access',
    refreshToken: null,
    expiresAt: null,
    merchantId: `m-${stamp}`,
  });

  const connection = await prisma.posConnection.findFirstOrThrow({
    where: { storeId: store.id, provider: PosProvider.SQUARE },
  });

  const product = await prisma.product.create({
    data: { name: `Backfill ${stamp}`, department: 'PRODUCE', retailPrice: 3 },
  });
  const externalItemId = `cat-${stamp}`;
  await prisma.posItemMatch.create({
    data: {
      connectionId: connection.id,
      externalItemId,
      externalName: 'avocado',
      externalSku: null,
      productId: product.id,
    },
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

  const pastCursor = new Date('2026-06-01T20:43:00Z');
  await prisma.posConnection.update({
    where: { id: connection.id },
    data: {
      lastSyncedAt: pastCursor,
      salesSyncFrom: new Date('2026-06-01T00:00:00Z'),
    },
  });

  const orderId = `ord-backfill-${stamp}`;
  const lineId = `line-backfill-${stamp}`;
  const pendingSale: PosSale = {
    storeId: store.id,
    productId: product.id,
    externalItemId,
    externalItemName: 'avocado',
    externalOrderId: orderId,
    externalLineId: lineId,
    quantity: 1,
    unitLabel: 'each',
    lineRevenueCad: 3,
    soldAt: new Date('2026-06-01T20:42:00Z'),
    isRefund: false,
  };

  const fakeAdapter: PosAdapter = {
    provider: 'SQUARE',
    async listCatalogItems() {
      return [];
    },
    async fetchSales() {
      return [pendingSale];
    },
    async refreshAccessToken() {
      return { accessToken: 'fake-access', refreshToken: null, expiresAt: null };
    },
    async revokeConnection() {},
  };

  t.after(async () => {
    if (prevKey === undefined) delete process.env.POS_TOKEN_ENCRYPTION_KEY;
    else process.env.POS_TOKEN_ENCRYPTION_KEY = prevKey;
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'sale:pos:square:' } } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.posSaleImport.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posItemMatch.deleteMany({ where: { connectionId: connection.id } });
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.product.delete({ where: { id: product.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  const result = await syncSquareConnectionForStore({
    storeId: store.id,
    staffId: 'test-sync',
    adapterOverride: fakeAdapter,
    advanceCursor: false,
  });
  assert.equal(result.posted, 1);
  const unchanged = await prisma.posConnection.findUnique({ where: { id: connection.id } });
  assert.equal(unchanged?.lastSyncedAt?.toISOString(), pastCursor.toISOString());
});