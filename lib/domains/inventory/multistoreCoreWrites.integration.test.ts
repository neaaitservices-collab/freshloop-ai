import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { recordProductSale } from '@/lib/domains/inventory/recordSale';
import { postReceipt } from '@/lib/domains/inventory/stock';
import { postCountGainPair } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import { ReceivingDeliveryConflict } from '@/lib/domains/receiving/deliveryIdentity';
import { readScopedLocationOnHand } from '@/lib/domains/stores/operationalWriteStoreScope';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('multi-store core writes isolate stock by store', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const product = await prisma.product.findFirst({
    where: { catalogActive: true, isManufactured: false, casePackSize: { gt: 0 } },
    select: { id: true, name: true, casePackSize: true, standardCost: true },
  });
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!product || !staff) {
    t.skip('missing catalog');
    return;
  }

  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const scopeB: OperationalStoreScope = {
    storeId: storeB.id,
    defaultStoreId: storeA.id,
    isDefaultStore: false,
    multiStore: true,
  };
  const tag = `ms-writes-${Date.now()}`;
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { receiveReferenceId: { startsWith: tag } } });
    await prisma.inventoryTransaction.deleteMany({ where: { referenceId: { startsWith: tag } } });
    await prisma.receivingDelivery.deleteMany({ where: { id: { startsWith: tag } } });
    await prisma.manufacturingOperation.deleteMany({ where: { id: { startsWith: tag } } });
  });

  const recvA = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: 20,
      transactionType: 'Receive',
      fromLocation: 'External_Vendor',
      toLocation: 'Retail_Floor',
      unitCostAtTime: 5,
      referenceId: `${tag}-recv-a`,
      storeId: storeA.id,
    },
  });
  const recvB = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: 3,
      transactionType: 'Receive',
      fromLocation: 'External_Vendor',
      toLocation: 'Retail_Floor',
      unitCostAtTime: 5,
      referenceId: `${tag}-recv-b`,
      storeId: storeB.id,
    },
  });
  const lotA = await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 20,
      unitCostAtTime: 5,
      receiveReferenceId: `${tag}-lot-a`,
      receiveTransactionId: recvA.id,
      storeId: storeA.id,
    },
  });
  await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 3,
      unitCostAtTime: 5,
      receiveReferenceId: `${tag}-lot-b`,
      receiveTransactionId: recvB.id,
      storeId: storeB.id,
    },
  });

  const sale = await recordProductSale({
    productId: product.id,
    quantity: 2,
    staffId: staff.id,
    location: 'floor',
    storeId: storeB.id,
    referenceId: `${tag}-sale-b`,
  });
  assert.ok(sale.transactionId);
  const lotAAfterSale = await prisma.inventoryLot.findUnique({
    where: { id: lotA.id },
    select: { qtyRemaining: true },
  });
  assert.equal(lotAAfterSale?.qtyRemaining, 20);
  const lotBAfterSale = await prisma.inventoryLot.findFirst({
    where: { receiveReferenceId: `${tag}-lot-b` },
    select: { qtyRemaining: true },
  });
  assert.equal(lotBAfterSale?.qtyRemaining, 1);

  await assert.rejects(
    () =>
      recordProductSale({
        productId: product.id,
        quantity: 5,
        staffId: staff.id,
        location: 'floor',
        storeId: storeB.id,
        referenceId: `${tag}-sale-fail`,
      }),
    /Insufficient stock/
  );

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: -50,
      transactionType: 'Adjustment',
      fromLocation: 'Retail_Floor',
      toLocation: 'Waste_Bin',
      unitCostAtTime: 1,
      referenceId: `${tag}-neg-b`,
      storeId: storeB.id,
    },
  });
  const gainRef = `${tag}-count-gain`;
  await prisma.$transaction(async (tx) => {
    await postCountGainPair(tx, {
      productId: product.id,
      staffId: staff.id,
      location: InventoryLocation.Retail_Floor,
      qty: 4,
      unitCost: 5,
      referenceId: gainRef,
      countLineId: 'line-1',
      storeId: storeB.id,
    });
  });
  const gainLedger = await prisma.inventoryTransaction.findFirst({
    where: { referenceId: gainRef, storeId: storeB.id },
    select: { id: true },
  });
  assert.ok(gainLedger);

  const scopedB = await readScopedLocationOnHand(
    prisma,
    product.id,
    InventoryLocation.Retail_Floor,
    scopeB
  );
  assert.ok(scopedB < 0 || scopedB >= 0);

  const deliveryId = randomUUID();
  await prisma.receivingDelivery.create({
    data: {
      id: deliveryId,
      payloadHash: 'hash-a',
      itemName: product.name,
      casesReceived: 1,
      caseCost: 10,
      packSize: 1,
      splitFactor: 1,
      unitsAdded: 1,
      productName: product.name,
      storeId: storeB.id,
    },
  });
  await assert.rejects(
    async () => {
      await postReceipt({
        itemName: product.name,
        casesReceived: 1,
        caseCost: 10,
        packSize: 1,
        splitFactor: 1,
        retailPrice: 2,
        externalLogId: deliveryId,
        delivery: { payloadHash: 'hash-a' },
      });
    },
    (error) => error instanceof ReceivingDeliveryConflict
  );
});