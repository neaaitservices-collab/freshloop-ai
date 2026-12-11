import assert from 'node:assert/strict';
import test from 'node:test';
import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import { advancePosSyncCursorIfClean } from '@/lib/domains/pos/syncSquareCursor';

const hasDb = canRunDbIntegrationTests();

test('advancePosSyncCursorIfClean skips lastSyncedAt when failures exist', { skip: !hasDb }, async (t) => {
  const stamp = `sync-cursor-skip-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'sync cursor' } });
  const original = new Date('2026-01-01T12:00:00Z');
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
      lastSyncedAt: original,
    },
  });
  t.after(async () => {
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  await advancePosSyncCursorIfClean({
    db: prisma,
    connectionId: connection.id,
    until: new Date('2026-06-01T00:00:00Z'),
    failedCount: 2,
  });
  const row = await prisma.posConnection.findUnique({ where: { id: connection.id } });
  assert.equal(row?.lastSyncedAt?.toISOString(), original.toISOString());
});

test('advancePosSyncCursorIfClean advances lastSyncedAt when sync is clean', { skip: !hasDb }, async (t) => {
  const stamp = `sync-cursor-adv-${Date.now()}`;
  const store = await prisma.store.create({ data: { slug: stamp, name: 'sync cursor adv' } });
  const connection = await prisma.posConnection.create({
    data: {
      storeId: store.id,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.CONNECTED,
      lastSyncedAt: new Date('2026-01-01T12:00:00Z'),
    },
  });
  const until = new Date('2026-06-15T08:00:00Z');
  t.after(async () => {
    await prisma.posConnection.delete({ where: { id: connection.id } });
    await prisma.store.delete({ where: { id: store.id } });
  });

  await advancePosSyncCursorIfClean({
    db: prisma,
    connectionId: connection.id,
    until,
    failedCount: 0,
  });
  const row = await prisma.posConnection.findUnique({ where: { id: connection.id } });
  assert.equal(row?.lastSyncedAt?.toISOString(), until.toISOString());
});