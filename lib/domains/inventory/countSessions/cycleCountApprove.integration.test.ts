import assert from 'node:assert/strict';
import test from 'node:test';
import { InventoryLocation, TransactionType } from '@prisma/client';
import { setManagerStaffTestAuth } from '@/lib/auth/managerStaffTestAuth';
import type { AuthSessionUser } from '@/lib/auth/staffSnapshot';
import { prisma } from '@/lib/db/prisma';
import { approveCountSession } from '@/lib/domains/inventory/countSessions/countSessionApprove';
import {
  createCountSession,
  submitCountSession,
  upsertCountLine,
} from '@/lib/domains/inventory/countSessions/countSessions';
import { loadCycleCountDue } from '@/lib/domains/inventory/countSessions/cycleCountDue';
import { addCalendarDays, torontoYmd } from '@/lib/domains/stats/storeTime';
import { isFreshloopCiTestDatabase } from '@/lib/testing/databaseTestGuard';

const hasCiDb = isFreshloopCiTestDatabase(process.env.DATABASE_URL);

function user(role: AuthSessionUser['role'], id: string): AuthSessionUser {
  return {
    id,
    name: role,
    email: `${id}@example.com`,
    role,
    position: 'Staff',
    hourlyRate: null,
  };
}

test('approving a submitted count clears weekly cycle due reminder', { skip: !hasCiDb }, async (t) => {
  try {
    await prisma.$connect();
  } catch {
    t.skip('Database unreachable.');
    return;
  }

  const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const store = await prisma.store.create({
    data: { slug: `cycle-due-${stamp}`, name: `Cycle due store ${stamp}` },
  });
  const product = await prisma.product.create({
    data: {
      name: `Cycle due sku ${stamp}`,
      department: 'GROCERY',
      unitType: 'UNIT',
      standardCost: 1,
      retailPrice: 3,
      catalogActive: true,
    },
  });
  const staffId = `mgr-cycle-${stamp}`;
  const oldLast = new Date('2026-01-01T05:00:00.000Z');
  const existingSetting = await prisma.storeSetting.findFirst({ orderBy: { updatedAt: 'desc' } });
  if (existingSetting) {
    await prisma.storeSetting.update({
      where: { id: existingSetting.id },
      data: { lastWeeklyCycleCountAt: oldLast, lastMonthlyFullCountAt: oldLast },
    });
  } else {
    await prisma.storeSetting.create({
      data: { lastWeeklyCycleCountAt: oldLast, lastMonthlyFullCountAt: oldLast },
    });
  }

  t.after(async () => {
    setManagerStaffTestAuth(null);
    await prisma.ledgerIdempotencyKey.deleteMany({ where: { key: { startsWith: 'COUNT-APPROVE-' } } }).catch(() => undefined);
    await prisma.countLine.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.countSession.deleteMany({ where: { startedBy: staffId } }).catch(() => undefined);
    await prisma.inventoryTransaction.deleteMany({ where: { productId: product.id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    await prisma.store.delete({ where: { id: store.id } }).catch(() => undefined);
  });

  await prisma.inventoryTransaction.create({
    data: {
      productId: product.id,
      staffId,
      qtyChange: 10,
      transactionType: TransactionType.Receive,
      fromLocation: InventoryLocation.External_Vendor,
      toLocation: InventoryLocation.Main_Storage,
      unitCostAtTime: 1,
      referenceId: `RCV-${stamp}`,
    },
  });

  const today = torontoYmd(new Date());
  const dueBefore = await loadCycleCountDue();
  assert.equal(dueBefore.weeklyDue, true);
  assert.equal(addCalendarDays(torontoYmd(oldLast), 7) <= today, true);

  setManagerStaffTestAuth(async () => user('STORE_MANAGER', staffId));
  const session = await createCountSession({
    actorId: staffId,
    scopeLocation: InventoryLocation.Main_Storage,
  });
  await upsertCountLine({
    sessionId: session.id,
    actorId: staffId,
    productId: product.id,
    location: InventoryLocation.Main_Storage,
    quantity: 10,
    unit: 'units',
  });
  await submitCountSession({ sessionId: session.id, actorId: staffId });
  await approveCountSession({ sessionId: session.id, actorId: staffId });

  const dueAfter = await loadCycleCountDue();
  assert.equal(dueAfter.weeklyDue, false);

  const refreshed = await prisma.storeSetting.findFirst({
    orderBy: { updatedAt: 'desc' },
    select: { lastWeeklyCycleCountAt: true, lastMonthlyFullCountAt: true },
  });
  assert.ok(refreshed?.lastWeeklyCycleCountAt);
  assert.ok(refreshed.lastWeeklyCycleCountAt.getTime() > oldLast.getTime());
  assert.equal(refreshed.lastMonthlyFullCountAt?.getTime(), oldLast.getTime());
});