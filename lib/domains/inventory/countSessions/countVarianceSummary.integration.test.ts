import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import {
  createCountSession,
  submitCountSession,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { loadApprovedCountVarianceForRange } from '@/lib/domains/inventory/countSessions/countVarianceSummary';
import { unexplainedLossSinceLastApprovedCount } from '@/lib/domains/inventory/countSessions/lossReport';
import {
  deleteCountApproveIdempotencyForSessionIds,
  ensureCountSessionsFixtureStore,
} from '@/lib/domains/inventory/countSessions/testStoreFixture';
import { getAdminPeriodFigures, invalidateStoreStats } from '@/lib/domains/stats/storeStats';
import { torontoYmd } from '@/lib/domains/stats/storeTime';
import { acquireCycleCountSettingsLock } from '@/lib/testing/cycleCountSettingsLock';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function wideOpenRange(instant: Date) {
  const ymd = torontoYmd(instant);
  return {
    from: ymd,
    to: ymd,
    startUtc: new Date(0),
    endUtc: new Date('2099-01-01T00:00:00.000Z'),
  };
}

async function approveLocationCount(stamp: string, countedQty: number) {
  const staffId = `variance-${stamp}`;
  const product = await prisma.product.create({
    data: {
      name: `Variance sku ${stamp}`,
      department: 'PRODUCE',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 3,
      catalogActive: true,
    },
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 80,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  const session = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
  });

  const line = await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: countedQty,
    unit: 'units',
  });

  await submitCountSession({ sessionId: session.id, actorId: staffId });
  await approveCountSession({ sessionId: session.id, actorId: staffId, actorRole: 'ADMIN' });

  return { staffId, product, session, line };
}

test('approved shortage increases range loss and session loss dollars', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let sessionId: string | null = null;
  let productId: string | null = null;
  const staffId = `variance-short-${stamp}`;
  const window = wideOpenRange(new Date());
  const before = await loadApprovedCountVarianceForRange(window);
  const approved = await approveLocationCount(stamp, 75);
  sessionId = approved.session.id;
  productId = approved.product.id;

  t.after(async () => {
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    if (productId) {
      await prisma.countLine.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventoryLot.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventoryTransaction.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.product.delete({ where: { id: productId } }).catch(() => undefined);
    }
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
  });

  const lineLossRows = await prisma.inventoryTransaction.findMany({
    where: {
      referenceId: `COUNT-LINE-${approved.line.id}`,
      transactionType: TransactionType.COUNT_LOSS,
      qtyChange: { lt: 0 },
    },
    select: { qtyChange: true, unitCostAtTime: true },
  });
  const sessionLineLoss = Number(
    lineLossRows.reduce((sum, row) => sum + Math.abs(row.qtyChange) * row.unitCostAtTime, 0).toFixed(2)
  );
  assert.equal(sessionLineLoss, 5);

  const after = await loadApprovedCountVarianceForRange(window);
  assert.ok(after.lossDollars - before.lossDollars >= 5);
});

test('unexplained loss still counts session rows when approvedAt is after ledger timestamps', {
  skip: !hasCiDb,
}, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}-race`;
  let sessionId: string | null = null;
  let productId: string | null = null;
  const staffId = `variance-race-${stamp}`;

  const approved = await approveLocationCount(stamp, 75);
  sessionId = approved.session.id;
  productId = approved.product.id;

  t.after(async () => {
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    if (productId) {
      await prisma.countLine.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventoryLot.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventoryTransaction.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.product.delete({ where: { id: productId } }).catch(() => undefined);
    }
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
  });

  await prisma.countSession.update({
    where: { id: sessionId },
    data: { approvedAt: new Date(Date.now() + 5000) },
  });

  const loss = await unexplainedLossSinceLastApprovedCount();
  assert.ok(loss >= 5);
});

test('approved overage increases range gain without loss delta', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });

  await ensureCountSessionsFixtureStore();
  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}-gain`;
  let sessionId: string | null = null;
  let productId: string | null = null;
  const staffId = `variance-gain-${stamp}`;

  const window = wideOpenRange(new Date());
  const before = await loadApprovedCountVarianceForRange(window);
  const approved = await approveLocationCount(stamp, 85);
  sessionId = approved.session.id;
  productId = approved.product.id;

  t.after(async () => {
    if (sessionId) {
      await deleteCountApproveIdempotencyForSessionIds([sessionId]);
    }
    if (productId) {
      await prisma.countLine.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventoryLot.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.inventoryTransaction.deleteMany({ where: { productId } }).catch(() => undefined);
      await prisma.product.delete({ where: { id: productId } }).catch(() => undefined);
    }
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
  });

  const gainRows = await prisma.inventoryTransaction.findMany({
    where: {
      referenceId: `COUNT-LINE-${approved.line.id}`,
      transactionType: TransactionType.COUNT_GAIN,
      qtyChange: { gt: 0 },
    },
    select: { qtyChange: true, unitCostAtTime: true },
  });
  const sessionLineGain = Number(
    gainRows.reduce((sum, row) => sum + row.qtyChange * row.unitCostAtTime, 0).toFixed(2)
  );
  assert.equal(sessionLineGain, 5);
  const after = await loadApprovedCountVarianceForRange(window);
  assert.equal(after.gainDollars - before.gainDollars, 5);
  assert.equal(after.lossDollars - before.lossDollars, 0);
});

test('getAdminPeriodFigures exposes count variance fields', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const releaseCycleLock = await acquireCycleCountSettingsLock();
  t.after(async () => {
    await releaseCycleLock();
  });

  await ensureCountSessionsFixtureStore();
  invalidateStoreStats();
  const range = wideOpenRange(new Date());
  const figures = await getAdminPeriodFigures(range);
  assert.equal(typeof figures.countLossDollars === 'number' || figures.countLossDollars === null, true);
  assert.equal(typeof figures.countGainDollars === 'number' || figures.countGainDollars === null, true);
  if (figures.countLossDollars != null) {
    assert.equal(Number.isFinite(figures.countLossDollars), true);
  }
  if (figures.countGainDollars != null) {
    assert.equal(Number.isFinite(figures.countGainDollars), true);
  }
});