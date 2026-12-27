import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getCurrentStock } from '@/lib/domains/inventory/ledger';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import {
  createCountSession,
  getCountSessionReview,
  submitCountSession,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { loadUnexplainedLossReport, lossReportRange } from '@/lib/domains/inventory/countSessions/lossReport';
import { acquireCycleCountSettingsLock } from '@/lib/testing/cycleCountSettingsLock';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';
import {
  deleteCountApproveIdempotencyForSessionIds,
  ensureCountSessionsFixtureStore,
} from '@/lib/domains/inventory/countSessions/testStoreFixture';
import { torontoToday } from '@/lib/domains/stats/storeTime';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

async function seedReceive(
  productId: string,
  staffId: string,
  qty: number,
  location: InventoryLocation,
  ref: string
): Promise<void> {
  await prisma.inventoryTransaction.create({
    data: {
      productId,
      staffId,
      qtyChange: qty,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: location,
      unitCostAtTime: 1,
      referenceId: ref,
    },
  });
}

test('department count uses store total and posts loss from Retail_Floor', { skip: !hasCiDb }, async (t) => {
  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });
  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `all-loc-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Apples ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 3,
      catalogActive: true,
    },
  });
  let sessionId: string | null = null;
  t.after(async () => {
    if (sessionId) await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await seedReceive(product.id, staffId, 80, InventoryLocation.Retail_Floor, `RCV-${stamp}`);
  const session = await createCountSession({ actorId: staffId, scopeDepartment: 'PRODUCE' });
  sessionId = session.id;
  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 75,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  const review = await getCountSessionReview(session.id);
  const reviewLine = review.lines.find((row) => row.productId === product.id);
  assert.equal(reviewLine?.expectedQtyAtCount, 80);
  assert.equal(reviewLine?.varianceUnits, -5);

  await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 75);
  const lossRows = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      referenceId: `COUNT-LINE-${line.id}`,
      transactionType: TransactionType.COUNT_LOSS,
      qtyChange: { lt: 0 },
    },
    select: { fromLocation: true, qtyChange: true },
  });
  assert.equal(lossRows.length, 1);
  assert.equal(lossRows[0]?.fromLocation, InventoryLocation.Retail_Floor);

  const second = await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });
  assert.equal(second.idempotent, true);
  const lossCount = await prisma.inventoryTransaction.count({
    where: { productId: product.id, referenceId: `COUNT-LINE-${line.id}` },
  });
  assert.equal(lossCount, 2);
});

test('loss splits across buckets with one COUNT-LINE pair per location', { skip: !hasCiDb }, async (t) => {
  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });
  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `split-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Split ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  let sessionId: string | null = null;
  t.after(async () => {
    if (sessionId) await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await seedReceive(product.id, staffId, 10, InventoryLocation.Main_Storage, `ST-${stamp}`);
  await seedReceive(product.id, staffId, 10, InventoryLocation.Retail_Floor, `FL-${stamp}`);
  const session = await createCountSession({ actorId: staffId, scopeDepartment: 'GROCERY' });
  sessionId = session.id;
  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 5,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });

  const negatives = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      referenceId: `COUNT-LINE-${line.id}`,
      transactionType: TransactionType.COUNT_LOSS,
      qtyChange: { lt: 0 },
    },
    select: { fromLocation: true, qtyChange: true },
  });
  assert.equal(negatives.length, 2);
  const lossUnits = negatives.reduce((sum, row) => sum + Math.abs(row.qtyChange), 0);
  assert.equal(lossUnits, 15);
});

test('gain posts to dominant location or Retail_Floor when empty', { skip: !hasCiDb }, async (t) => {
  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });
  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `gain-${stamp}`;

  const productA = await prisma.product.create({
    data: {
      name: `Gain A ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  const productB = await prisma.product.create({
    data: {
      name: `Gain B ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  const sessionIds: string[] = [];
  t.after(async () => {
    if (sessionIds.length) await deleteCountApproveIdempotencyForSessionIds(sessionIds);
    for (const id of [productA.id, productB.id]) {
      await prisma.countLine.deleteMany({ where: { productId: id } }).catch(() => undefined);
      await prisma.inventoryLot.deleteMany({ where: { productId: id } }).catch(() => undefined);
      await prisma.inventoryTransaction.deleteMany({ where: { productId: id } }).catch(() => undefined);
      await prisma.product.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
  });

  await seedReceive(productA.id, staffId, 20, InventoryLocation.Retail_Floor, `GA-${stamp}`);
  const sessionA = await createCountSession({ actorId: staffId, scopeDepartment: 'GROCERY' });
  sessionIds.push(sessionA.id);
  const lineA = await upsertCountLine({
    sessionId: sessionA.id,
    actorId: staffId,
    productId: productA.id,
    location: InventoryLocation.Main_Storage,
    quantity: 25,
    unit: 'units',
  });
  await submitCountSession({ sessionId: sessionA.id, actorId: staffId });
  await approveCountSession({ sessionId: sessionA.id, actorId: staffId, actorRole: 'ADMIN' });
  assert.equal(await getCurrentStock(productA.id, InventoryLocation.Retail_Floor), 25);

  const gainRows = await prisma.inventoryTransaction.findMany({
    where: {
      productId: productA.id,
      referenceId: `COUNT-LINE-${lineA.id}`,
      transactionType: TransactionType.COUNT_GAIN,
      qtyChange: { gt: 0 },
    },
    select: { toLocation: true },
  });
  assert.ok(gainRows.some((row) => row.toLocation === InventoryLocation.Retail_Floor));

  const sessionB = await createCountSession({ actorId: staffId, scopeDepartment: 'GROCERY' });
  sessionIds.push(sessionB.id);
  await upsertCountLine({
    sessionId: sessionB.id,
    actorId: staffId,
    productId: productB.id,
    location: InventoryLocation.Main_Storage,
    quantity: 5,
    unit: 'units',
  });
  await submitCountSession({ sessionId: sessionB.id, actorId: staffId });
  await approveCountSession({ sessionId: sessionB.id, actorId: staffId, actorRole: 'ADMIN' });
  assert.equal(await getCurrentStock(productB.id, InventoryLocation.Retail_Floor), 5);
});

test('duplicate lines sum to one variance posting', { skip: !hasCiDb }, async (t) => {
  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });
  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `dup-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Dup ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  let sessionId: string | null = null;
  t.after(async () => {
    if (sessionId) await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await seedReceive(product.id, staffId, 80, InventoryLocation.Retail_Floor, `DUP-${stamp}`);
  const session = await createCountSession({ actorId: staffId, scopeDepartment: 'GROCERY' });
  sessionId = session.id;
  await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Retail_Floor,
    quantity: 40,
    unit: 'units',
  });
  await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 35,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  const review = await getCountSessionReview(session.id);
  const reviewLineId = review.lines[0]?.id;
  assert.ok(reviewLineId);
  await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });
  const lossNeg = await prisma.inventoryTransaction.findMany({
    where: {
      productId: product.id,
      referenceId: `COUNT-LINE-${reviewLineId}`,
      transactionType: TransactionType.COUNT_LOSS,
      qtyChange: { lt: 0 },
    },
  });
  assert.equal(lossNeg.length, 1);
  assert.equal(Math.abs(lossNeg[0]?.qtyChange ?? 0), 5);
});

test('location-scoped session unchanged', { skip: !hasCiDb }, async (t) => {
  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });
  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `scoped-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Scoped ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 2,
      catalogActive: true,
    },
  });
  let sessionId: string | null = null;
  t.after(async () => {
    if (sessionId) await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await seedReceive(product.id, staffId, 10, InventoryLocation.Main_Storage, `SC-${stamp}`);
  await seedReceive(product.id, staffId, 50, InventoryLocation.Retail_Floor, `SCF-${stamp}`);
  const session = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
  });
  sessionId = session.id;
  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 8,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  const review = await getCountSessionReview(session.id);
  assert.equal(review.lines[0]?.expectedQtyAtCount, 10);
  await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Main_Storage), 8);
  assert.equal(await getCurrentStock(product.id, InventoryLocation.Retail_Floor), 50);
  const lossRows = await prisma.inventoryTransaction.count({
    where: { referenceId: `COUNT-LINE-${line.id}` },
  });
  assert.equal(lossRows, 2);
});

test('loss report still picks up count loss rows', { skip: !hasCiDb }, async (t) => {
  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });
  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const staffId = `lr-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Loss report ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 2,
      retailPrice: 4,
      catalogActive: true,
    },
  });
  let sessionId: string | null = null;
  t.after(async () => {
    if (sessionId) await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryLot.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
  });

  await seedReceive(product.id, staffId, 10, InventoryLocation.Retail_Floor, `LR-${stamp}`);
  const session = await createCountSession({ actorId: staffId, scopeDepartment: 'GROCERY' });
  sessionId = session.id;
  await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 8,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });
  const report = await loadUnexplainedLossReport(lossReportRange('90d'));
  const match = report.topProducts.find((row) => row.productId === product.id);
  assert.ok(match);
  assert.ok((match?.dollars ?? 0) > 0);
  const lossNeg = await prisma.inventoryTransaction.count({
    where: {
      productId: product.id,
      transactionType: TransactionType.COUNT_LOSS,
      qtyChange: { lt: 0 },
    },
  });
  assert.ok(lossNeg >= 1);
  void torontoToday();
});