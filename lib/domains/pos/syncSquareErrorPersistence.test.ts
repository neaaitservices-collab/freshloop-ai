import assert from 'node:assert/strict';
import test from 'node:test';
import { PosConnectionStatus, PosProvider } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canRunDbIntegrationTests } from '@/lib/testing/databaseTestGuard';
import type { PosAdapter } from '@/lib/domains/pos/adapter';
import {
  clearSquareConnection,
  clearSquareSyncError,
  getStoreSquareConnection,
  recordSquareSyncError,
  saveSquareTokens,
} from '@/lib/domains/pos/connections';
import { setSquareFetchForTests } from '@/lib/domains/pos/square/http';
import { syncSquareConnectionForStore } from '@/lib/domains/pos/syncSquare';

const hasDb = canRunDbIntegrationTests();

function fakeAdapter(overrides: Partial<PosAdapter> = {}): PosAdapter {
  return {
    provider: 'SQUARE',
    async listCatalogItems() {
      return [];
    },
    async fetchSales() {
      return [];
    },
    async refreshAccessToken() {
      return { accessToken: 'fake-access', refreshToken: 'fake-refresh', expiresAt: null };
    },
    async revokeConnection() {},
    ...overrides,
  };
}

async function withEncryptionKey<T>(run: () => Promise<T>): Promise<T> {
  const prevKey = process.env.POS_TOKEN_ENCRYPTION_KEY;
  if (!prevKey?.trim()) {
    process.env.POS_TOKEN_ENCRYPTION_KEY = 'test-pos-key-for-round-trip-32b!!';
  }
  try {
    return await run();
  } finally {
    if (prevKey === undefined) delete process.env.POS_TOKEN_ENCRYPTION_KEY;
    else process.env.POS_TOKEN_ENCRYPTION_KEY = prevKey;
  }
}

async function seedConnectedStore(stamp: string) {
  const store = await prisma.store.create({ data: { slug: stamp, name: `POS health ${stamp}` } });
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
    refreshToken: 'fake-refresh',
    expiresAt: new Date('2027-02-01T00:00:00.000Z'),
    merchantId: `m-${stamp}`,
  });
  const connection = await prisma.posConnection.findFirstOrThrow({
    where: { storeId: store.id, provider: PosProvider.SQUARE },
  });
  return { store, connection };
}

async function cleanupStore(storeId: string, connectionId: string) {
  await prisma.posSaleImport.deleteMany({ where: { connectionId } });
  await prisma.posItemMatch.deleteMany({ where: { connectionId } });
  await prisma.posConnection.deleteMany({ where: { id: connectionId } });
  await prisma.store.deleteMany({ where: { id: storeId } });
}

test('syncSquareConnectionForStore persists catalog errors and rethrows', { skip: !hasDb }, async (t) => {
  await withEncryptionKey(async () => {
    const stamp = `pos-sync-error-${Date.now()}`;
    const { store, connection } = await seedConnectedStore(stamp);
    t.after(async () => {
      await cleanupStore(store.id, connection.id);
    });

    await assert.rejects(
      () =>
        syncSquareConnectionForStore({
          storeId: store.id,
          staffId: 'test-sync',
          adapterOverride: fakeAdapter({
            async listCatalogItems() {
              throw new Error('Square catalog unavailable');
            },
          }),
        }),
      /Square catalog unavailable/
    );

    const row = await prisma.posConnection.findUniqueOrThrow({ where: { id: connection.id } });
    assert.equal(row.lastSyncError, 'Square catalog unavailable');
    assert.ok(row.lastSyncErrorAt instanceof Date);
  });
});

test('syncSquareConnectionForStore persists refresh errors and rethrows', { skip: !hasDb }, async (t) => {
  await withEncryptionKey(async () => {
    const stamp = `pos-refresh-error-${Date.now()}`;
    const { store, connection } = await seedConnectedStore(stamp);
    const prevAppId = process.env.SQUARE_APPLICATION_ID;
    const prevSecret = process.env.SQUARE_APPLICATION_SECRET;
    process.env.SQUARE_APPLICATION_ID = 'app-id';
    process.env.SQUARE_APPLICATION_SECRET = 'app-secret';
    setSquareFetchForTests(async () => {
      return new Response(JSON.stringify({ errors: [{ detail: 'Refresh token revoked' }] }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    });
    t.after(async () => {
      setSquareFetchForTests(null);
      if (prevAppId === undefined) delete process.env.SQUARE_APPLICATION_ID;
      else process.env.SQUARE_APPLICATION_ID = prevAppId;
      if (prevSecret === undefined) delete process.env.SQUARE_APPLICATION_SECRET;
      else process.env.SQUARE_APPLICATION_SECRET = prevSecret;
      await cleanupStore(store.id, connection.id);
    });

    await assert.rejects(
      () =>
        syncSquareConnectionForStore({
          storeId: store.id,
          staffId: 'test-sync',
        }),
      /Refresh token revoked/
    );

    const row = await prisma.posConnection.findUniqueOrThrow({ where: { id: connection.id } });
    assert.equal(row.lastSyncError, 'Refresh token revoked');
    assert.ok(row.lastSyncErrorAt instanceof Date);
  });
});

test('a clean Square sync clears lastSyncError and lastSyncErrorAt', { skip: !hasDb }, async (t) => {
  await withEncryptionKey(async () => {
    const stamp = `pos-sync-clear-${Date.now()}`;
    const { store, connection } = await seedConnectedStore(stamp);
    t.after(async () => {
      await cleanupStore(store.id, connection.id);
    });

    await recordSquareSyncError(connection.id, 'Previous Square failure');
    const result = await syncSquareConnectionForStore({
      storeId: store.id,
      staffId: 'test-sync',
      adapterOverride: fakeAdapter(),
    });
    assert.equal(result.failed.length, 0);

    const row = await prisma.posConnection.findUniqueOrThrow({ where: { id: connection.id } });
    assert.equal(row.lastSyncError, null);
    assert.equal(row.lastSyncErrorAt, null);
  });
});

test('saveSquareTokens and clearSquareConnection clear persisted sync errors', { skip: !hasDb }, async (t) => {
  await withEncryptionKey(async () => {
    const stamp = `pos-token-clear-${Date.now()}`;
    const { store, connection } = await seedConnectedStore(stamp);
    t.after(async () => {
      await cleanupStore(store.id, connection.id);
    });

    await recordSquareSyncError(connection.id, 'Needs reconnect');
    await saveSquareTokens({
      storeId: store.id,
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: new Date('2027-03-01T00:00:00.000Z'),
      merchantId: `m-${stamp}`,
    });
    const afterSave = await prisma.posConnection.findUniqueOrThrow({ where: { id: connection.id } });
    assert.equal(afterSave.lastSyncError, null);
    assert.equal(afterSave.lastSyncErrorAt, null);

    await recordSquareSyncError(connection.id, 'Disconnect should clear');
    await clearSquareConnection(store.id);
    const afterClear = await prisma.posConnection.findUniqueOrThrow({ where: { id: connection.id } });
    assert.equal(afterClear.lastSyncError, null);
    assert.equal(afterClear.lastSyncErrorAt, null);
    assert.equal(afterClear.status, PosConnectionStatus.DISCONNECTED);
  });
});

test('missing last_sync_error columns fall back without throwing', { skip: !hasDb }, async (t) => {
  await withEncryptionKey(async () => {
    const stamp = `pos-missing-col-${Date.now()}`;
    const { store, connection } = await seedConnectedStore(stamp);
    t.after(async () => {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "pos_connections" ADD COLUMN IF NOT EXISTS "last_sync_error" TEXT, ADD COLUMN IF NOT EXISTS "last_sync_error_at" TIMESTAMPTZ(3)'
      );
      await cleanupStore(store.id, connection.id);
    });

    await prisma.$executeRawUnsafe('ALTER TABLE "pos_connections" DROP COLUMN IF EXISTS "last_sync_error"');
    await prisma.$executeRawUnsafe('ALTER TABLE "pos_connections" DROP COLUMN IF EXISTS "last_sync_error_at"');

    const loaded = await getStoreSquareConnection(store.id);
    assert.equal(loaded?.id, connection.id);
    assert.equal(loaded?.lastSyncError, null);
    assert.equal(loaded?.lastSyncErrorAt, null);

    await recordSquareSyncError(connection.id, 'Should no-op');
    await clearSquareSyncError(connection.id);

    await saveSquareTokens({
      storeId: store.id,
      accessToken: 'fallback-access',
      refreshToken: 'fallback-refresh',
      expiresAt: new Date('2027-04-01T00:00:00.000Z'),
      merchantId: `m-${stamp}`,
    });
    await clearSquareConnection(store.id);

    const disconnected = await getStoreSquareConnection(store.id);
    assert.equal(disconnected?.status, PosConnectionStatus.DISCONNECTED);
    assert.equal(disconnected?.lastSyncError, null);
  });
});
