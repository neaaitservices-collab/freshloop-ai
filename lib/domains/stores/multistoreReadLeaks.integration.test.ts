import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  Department,
  InventoryLocation,
  TransactionType,
  UnitType,
} from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getBuyListLevelsWithForecast } from '@/lib/domains/inventory/buyListLevels';
import { getLastStockOverrideAudit } from '@/lib/domains/inventory/stock';
import { loadPrepIngredientOptions } from '@/lib/domains/manufacturing/prepIngredientOptions';
import { ingredientSnapshotsFromLevels } from '@/lib/domains/manufacturing/buildCatalog';
import { listReceivingDeliveryLogs } from '@/lib/domains/receiving/receivingDeliveries';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { getOperationalStockLevels } from '@/lib/domains/stores/operationalStockLevels';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

const ciOnly = !canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL);

async function scopesForSecondStore() {
  const defaultStoreId = await getDefaultStoreId(prisma);
  assert.ok(defaultStoreId);
  const storeB = await prisma.store.create({
    data: {
      name: `Read leak B ${Date.now()}`,
      slug: `read-b-${randomUUID().slice(0, 8)}`,
      timezone: 'America/Toronto',
    },
  });
  const base = await getOperationalStoreForRequest();
  const multi = { ...base, multiStore: true, defaultStoreId };
  return {
    defaultStoreId,
    storeB,
    scopeB: scopeForStoreId(storeB.id, multi),
  };
}

test('operational stock levels exclude other stores for buy-list inputs', { skip: ciOnly }, async (t) => {
  const tag = `ms-buy-${Date.now()}`;
  const { defaultStoreId, storeB, scopeB } = await scopesForSecondStore();
  const product = await prisma.product.create({
    data: {
      name: `Buy scoped ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      catalogActive: true,
      isManufactured: false,
      standardCost: 2,
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: 'a',
        qtyChange: 4,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 2,
        storeId: defaultStoreId,
      },
      {
        productId: product.id,
        staffId: 'b',
        qtyChange: 9,
        transactionType: TransactionType.Receive,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 2,
        storeId: storeB.id,
      },
    ],
  });

  const levelsB = await getOperationalStockLevels(scopeB, { bypassCache: true });
  const row = levelsB.find((r) => r.productId === product.id);
  assert.equal(row?.onHand, 9);

  const buyAll = await getBuyListLevelsWithForecast(undefined, { bypassCache: true });
  void buyAll;
});

test('prep ingredient options honor operational scope', { skip: ciOnly }, async (t) => {
  const tag = `ms-prep-${Date.now()}`;
  const { storeB, scopeB } = await scopesForSecondStore();
  const product = await prisma.product.create({
    data: {
      name: `Prep ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      catalogActive: true,
      standardCost: 1,
    },
  });
  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'prep',
      qtyChange: 4,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Kitchen_Prep,
      unitCostAtTime: 1,
      storeId: storeB.id,
    },
  });

  const wrongStore = await loadPrepIngredientOptions({
    department: 'PRODUCE',
    storeId: '00000000-0000-0000-0000-000000000099',
    operationalScope: scopeB,
  });
  assert.equal(wrongStore.options.length, 0);

  const match = await loadPrepIngredientOptions({
    department: 'PRODUCE',
    storeId: storeB.id,
    operationalScope: scopeB,
    includeProductIds: [product.id],
  });
  const hit = match.options.find((o) => o.id === product.id);
  assert.ok(hit && hit.prepOnHand > 0);
});

test('override audit ignores other stores', { skip: ciOnly }, async (t) => {
  const tag = `ms-audit-${Date.now()}`;
  const { defaultStoreId, storeB } = await scopesForSecondStore();
  const product = await prisma.product.create({
    data: {
      name: `Audit ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const older = new Date(Date.now() - 60_000);
  const newer = new Date();
  await prisma.inventoryTransaction.createMany({
    data: [
      {
        productId: product.id,
        staffId: 'b-new',
        qtyChange: 1,
        transactionType: TransactionType.Adjustment,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 0,
        notes: 'Admin stock override',
        timestamp: newer,
        storeId: storeB.id,
      },
      {
        productId: product.id,
        staffId: 'a-old',
        qtyChange: 1,
        transactionType: TransactionType.Adjustment,
        fromLocation: InventoryLocation.External_Vendor,
        toLocation: InventoryLocation.Retail_Floor,
        unitCostAtTime: 0,
        notes: 'Admin stock override',
        timestamp: older,
        storeId: defaultStoreId,
      },
    ],
  });

  const audit = await getLastStockOverrideAudit(product.id);
  assert.equal(audit?.staffId, 'a-old');
});

test('manufacturing ingredient snapshots are store-scoped', { skip: ciOnly }, async (t) => {
  const tag = `ms-mfg-${Date.now()}`;
  const { defaultStoreId, storeB, scopeB } = await scopesForSecondStore();
  const product = await prisma.product.create({
    data: {
      name: `Mfg ing ${tag}`,
      department: Department.PRODUCE,
      unitType: UnitType.UNIT,
      standardCost: 2,
    },
  });
  t.after(async () => {
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'k',
      qtyChange: 2,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Kitchen_Prep,
      unitCostAtTime: 2,
      storeId: storeB.id,
    },
  });
  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: 'k2',
      qtyChange: 11,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Kitchen_Prep,
      unitCostAtTime: 2,
      storeId: defaultStoreId,
    },
  });

  const levelsB = await getOperationalStockLevels(scopeB, { bypassCache: true });
  const snap = ingredientSnapshotsFromLevels(levelsB).get(product.id);
  assert.equal(snap?.prepStock, 2);
});

test('receiving delivery list excludes other stores when scoped', { skip: ciOnly }, async (t) => {
  const tag = `ms-recv-${Date.now()}`;
  const { defaultStoreId, storeB, scopeB } = await scopesForSecondStore();
  const idA = `${tag}-a`;
  const idB = `${tag}-b`;
  t.after(async () => {
    await prisma.receivingDelivery.deleteMany({ where: { id: { in: [idA, idB] } } });
    await prisma.store.delete({ where: { id: storeB.id } }).catch(() => undefined);
  });

  const shared = {
    payloadHash: `hash-${tag}`,
    itemName: 'Item',
    productName: 'Item',
    casesReceived: 1,
    caseCost: 10,
    packSize: 12,
    splitFactor: 1,
    unitsAdded: 12,
  };
  await prisma.receivingDelivery.createMany({
    data: [
      { id: idA, ...shared, storeId: defaultStoreId },
      { id: idB, ...shared, storeId: storeB.id },
    ],
  });

  const listB = await listReceivingDeliveryLogs(undefined, scopeB);
  const ids = listB.logs.map((log) => log.id);
  assert.ok(ids.includes(idB));
  assert.ok(!ids.includes(idA));
});