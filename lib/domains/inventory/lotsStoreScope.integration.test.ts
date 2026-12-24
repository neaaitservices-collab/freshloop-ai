import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { consumeLotsFifo } from '@/lib/domains/inventory/lots';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('store-scoped waste depletes only that store lots', async (t) => {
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
    where: { catalogActive: true, isManufactured: false },
    select: { id: true, standardCost: true },
  });
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!product || !staff) {
    t.skip('missing catalog');
    return;
  }

  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const tag = `lot-scope-${Date.now()}`;
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { receiveReferenceId: { startsWith: tag } } });
    await prisma.inventoryTransaction.deleteMany({ where: { referenceId: { startsWith: tag } } });
  });

  const recvA = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: 5,
      transactionType: 'Receive',
      fromLocation: 'Main_Storage',
      toLocation: 'Retail_Floor',
      unitCostAtTime: 10,
      referenceId: `${tag}-recv-a`,
      storeId: storeA.id,
    },
  });
  const recvB = await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: 5,
      transactionType: 'Receive',
      fromLocation: 'Main_Storage',
      toLocation: 'Retail_Floor',
      unitCostAtTime: 12,
      referenceId: `${tag}-recv-b`,
      storeId: storeB.id,
    },
  });

  const lotA = await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 5,
      unitCostAtTime: 10,
      receivedAt: new Date(Date.UTC(2020, 0, 1)),
      receiveReferenceId: `${tag}-lot-a`,
      receiveTransactionId: recvA.id,
      storeId: storeA.id,
    },
  });
  const lotB = await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 5,
      unitCostAtTime: 12,
      receivedAt: new Date(Date.UTC(2024, 0, 1)),
      receiveReferenceId: `${tag}-lot-b`,
      receiveTransactionId: recvB.id,
      storeId: storeB.id,
    },
  });

  const scopeB: OperationalStoreScope = {
    storeId: storeB.id,
    defaultStoreId: storeA.id,
    isDefaultStore: false,
    multiStore: true,
  };

  await prisma.$transaction(async (tx) => {
    await consumeLotsFifo(tx, {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qty: 1,
      unitCost: 12,
      storeScope: scopeB,
    });
    await tx.inventoryTransaction.create({
      data: {
        productId: product.id,
        staffId: staff.id,
        qtyChange: -1,
        transactionType: 'Waste',
        fromLocation: 'Retail_Floor',
        toLocation: 'Waste_Bin',
        unitCostAtTime: 12,
        referenceId: `${tag}-waste-tx`,
        storeId: storeB.id,
      },
    });
  });

  const [afterA, afterB] = await Promise.all([
    prisma.inventoryLot.findUnique({ where: { id: lotA.id }, select: { qtyRemaining: true } }),
    prisma.inventoryLot.findUnique({ where: { id: lotB.id }, select: { qtyRemaining: true } }),
  ]);
  assert.equal(afterA?.qtyRemaining, 5);
  assert.equal(afterB?.qtyRemaining, 4);
});