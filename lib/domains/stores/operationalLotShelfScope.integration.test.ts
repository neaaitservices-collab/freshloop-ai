import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getStockLevels } from '@/lib/domains/inventory/stock';
import { getOperationalStockLevels } from '@/lib/domains/stores/operationalStockLevels';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { torontoToday } from '@/lib/domains/stats/storeTime';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

test('operational stock: multi-store scopes lot shelf and onHandCases', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }
  const stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    t.skip('needs 2 stores');
    return;
  }
  const staff = await prisma.user.findFirst({ select: { id: true } });
  if (!staff) {
    t.skip('no staff');
    return;
  }

  const tag = `lot-shelf-${Date.now()}`;
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const today = torontoToday();
  const [y, m, d] = today.split('-').map(Number);
  const exp = new Date(Date.UTC(y, m - 1, d - 2, 12, 0, 0));
  const received = new Date(Date.UTC(y, m - 1, d - 14, 12, 0, 0));

  const product = await prisma.product.create({
    data: {
      name: `Shelf scope ${tag}`,
      catalogActive: true,
      isManufactured: true,
      casePackSize: 2,
      rotationMode: 'EXPIRATION_DATE',
      shelfLifeDays: 7,
      shelfLifeSetAt: new Date(),
      rotationModeSetAt: new Date(),
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
    },
    select: { id: true },
  });

  t.after(async () => {
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } });
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId: staff.id,
      qtyChange: 1,
      transactionType: 'Adjustment',
      fromLocation: InventoryLocation.Retail_Floor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 1,
      referenceId: `${tag}-adj`,
      storeId: storeA.id,
    },
  });

  await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 1,
      unitCostAtTime: 1,
      receivedAt: received,
      expirationDate: exp,
      storeId: storeA.id,
    },
  });

  const scopeA: OperationalStoreScope = {
    storeId: storeA.id,
    defaultStoreId: storeA.id,
    isDefaultStore: true,
    multiStore: true,
  };
  const scopeB: OperationalStoreScope = {
    storeId: storeB.id,
    defaultStoreId: storeA.id,
    isDefaultStore: false,
    multiStore: true,
  };

  const [levelsA, levelsB, singleStore] = await Promise.all([
    getOperationalStockLevels(scopeA, { bypassCache: true }),
    getOperationalStockLevels(scopeB, { bypassCache: true }),
    getOperationalStockLevels(
      {
        storeId: storeA.id,
        defaultStoreId: storeA.id,
        isDefaultStore: true,
        multiStore: false,
      },
      { bypassCache: true }
    ),
  ]);

  const rowA = levelsA.find((r) => r.productId === product.id);
  const rowB = levelsB.find((r) => r.productId === product.id);
  assert.ok(rowA);
  assert.ok(rowB);
  assert.equal(rowB.onHand, 0);
  assert.equal(rowB.onHandCases, 0);
  assert.equal(rowB.shelfLifeLabel, '—');
  assert.equal(rowB.shelfLifeMuted, true);
  assert.equal(rowA.onHand, 1);
  assert.match(rowA.shelfLifeLabel, /^Expired \d+d ago$/);
  assert.equal(rowA.onHandCases, 0.5);

  const unscoped = await getStockLevels({ bypassCache: true });
  const single = singleStore.find((r) => r.productId === product.id);
  const globalRow = unscoped.find((r) => r.productId === product.id);
  assert.ok(single && globalRow);
  assert.equal(single.onHand, globalRow.onHand);
  assert.equal(single.shelfLifeLabel, globalRow.shelfLifeLabel);
});