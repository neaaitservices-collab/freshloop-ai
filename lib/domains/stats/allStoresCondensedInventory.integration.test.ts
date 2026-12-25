import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { loadAllStoresCondensedInventory } from '@/lib/domains/stats/allStoresCondensedInventory';
import { torontoToday, addCalendarDays } from '@/lib/domains/stats/storeTime';
import {
  canRunDbIntegrationTests,
  isFreshloopCiTestDatabase,
} from '@/lib/testing/databaseTestGuard';

async function seedFloorQty(
  productId: string,
  staffId: string,
  storeId: string | null,
  qty: number,
  ref: string
) {
  await prisma.inventoryTransaction.create({
    data: {
      productId,
      staffId,
      qtyChange: qty,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: 2,
      referenceId: ref,
      storeId,
    },
  });
}

test('loadAllStoresCondensedInventory rolls up per-store on-hand, low, and expiring', async (t) => {
  if (!canRunDbIntegrationTests() || !isFreshloopCiTestDatabase(process.env.DATABASE_URL)) {
    t.skip('freshloop_ci only');
    return;
  }

  const tag = `asi-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const extraStoreIds: string[] = [];
  const extraProductIds: string[] = [];
  const extraLotIds: string[] = [];
  const extraTxnIds: string[] = [];

  t.after(async () => {
    if (extraTxnIds.length) {
      await prisma.inventoryTransaction.deleteMany({ where: { id: { in: extraTxnIds } } });
    }
    if (extraLotIds.length) {
      await prisma.inventoryLot.deleteMany({ where: { id: { in: extraLotIds } } });
    }
    if (extraProductIds.length) {
      await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: extraProductIds } } });
      await prisma.inventoryLot.deleteMany({ where: { productId: { in: extraProductIds } } });
      await prisma.product.deleteMany({ where: { id: { in: extraProductIds } } });
    }
    if (extraStoreIds.length) {
      await prisma.store.deleteMany({ where: { id: { in: extraStoreIds } } });
    }
  });

  let stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (stores.length < 2) {
    const created = await prisma.store.create({
      data: { slug: `${tag}-b`, name: `Temp B ${tag}` },
    });
    extraStoreIds.push(created.id);
    stores = await prisma.store.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }
  const storeA = stores[0]!;
  const storeB = stores[1]!;
  const staff = await prisma.user.findFirst({ select: { id: true } });
  assert.ok(staff?.id);

  const product = await prisma.product.create({
    data: {
      name: `Condensed ${tag}`,
      department: 'PRODUCE',
      supplier: `Supplier ${tag}`,
      origin: `Origin ${tag}`,
      casePackSize: 12,
      parCases: 2,
      catalogActive: true,
      rotationMode: 'EXPIRATION_DATE',
      shelfLifeDays: 7,
    },
  });
  extraProductIds.push(product.id);

  const refA = `${tag}-a`;
  const refB = `${tag}-b`;
  const refLegacy = `${tag}-legacy`;
  await seedFloorQty(product.id, staff.id, storeA.id, 24, refA);
  await seedFloorQty(product.id, staff.id, storeB.id, 12, refB);
  await seedFloorQty(product.id, staff.id, null, 6, refLegacy);

  const tomorrow = addCalendarDays(torontoToday(), 1);
  const recvB = await prisma.inventoryTransaction.findFirst({
    where: { referenceId: refB },
    select: { id: true },
  });
  assert.ok(recvB?.id);
  const lot = await prisma.inventoryLot.create({
    data: {
      productId: product.id,
      storeId: storeB.id,
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: 12,
      unitCostAtTime: 2,
      receiveReferenceId: `${refB}-lot`,
      receiveTransactionId: recvB.id,
      expirationDate: new Date(`${tomorrow}T12:00:00.000Z`),
    },
  });
  extraLotIds.push(lot.id);

  const lowOnly = await prisma.product.create({
    data: {
      name: `Low only ${tag}`,
      department: 'DAIRY',
      casePackSize: 10,
      parCases: 5,
      catalogActive: true,
    },
  });
  extraProductIds.push(lowOnly.id);
  await seedFloorQty(lowOnly.id, staff.id, storeA.id, 10, `${tag}-low-a`);
  await seedFloorQty(lowOnly.id, staff.id, storeB.id, 60, `${tag}-low-b`);

  const mergedAway = await prisma.product.create({
    data: {
      name: `Merged ${tag}`,
      department: 'PRODUCE',
      catalogActive: true,
      mergedIntoId: product.id,
    },
  });
  extraProductIds.push(mergedAway.id);

  const inactive = await prisma.product.create({
    data: {
      name: `Inactive ${tag}`,
      department: 'PRODUCE',
      catalogActive: false,
    },
  });
  extraProductIds.push(inactive.id);

  const payload = await loadAllStoresCondensedInventory({ status: 'all' });
  const row = payload.rows.find((entry) => entry.productId === product.id);
  assert.ok(row, 'expected condensed row');
  assert.equal(row.cells[storeA.id]?.onHand, 30);
  assert.equal(row.cells[storeB.id]?.onHand, 12);
  assert.equal(row.total, 42);
  assert.equal(row.cells[storeB.id]?.expiring, true);
  assert.equal(row.cells[storeA.id]?.expiring, false);

  const lowRow = payload.rows.find((entry) => entry.productId === lowOnly.id);
  assert.ok(lowRow);
  assert.equal(lowRow.cells[storeA.id]?.low, true);
  assert.equal(lowRow.cells[storeB.id]?.low, false);

  const filteredDept = await loadAllStoresCondensedInventory({
    department: row.department,
    status: 'expiring',
    search: tag,
  });
  assert.equal(filteredDept.rows.length, 1);
  assert.equal(filteredDept.rows[0]?.productId, product.id);

  assert.equal(
    payload.rows.some((entry) => entry.productId === mergedAway.id),
    false
  );
  assert.equal(
    payload.rows.some((entry) => entry.productId === inactive.id),
    false
  );
});