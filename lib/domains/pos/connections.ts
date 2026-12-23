import { PosConnectionStatus, PosProvider, type Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { decryptPosSecret, encryptPosSecret } from '@/lib/domains/pos/tokenCrypto';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';

export async function getStoreSquareConnection(storeId: string) {
  return prisma.posConnection.findUnique({
    where: { storeId_provider: { storeId, provider: PosProvider.SQUARE } },
  });
}

export async function getCallerSquareConnection(db: typeof prisma = prisma) {
  const scope = await getOperationalStoreForRequest();
  const storeId = scope.multiStore ? scope.storeId : await callerStoreId(db);
  return getStoreSquareConnection(storeId);
}

export async function upsertPendingSquareConnection(storeId: string) {
  return prisma.posConnection.upsert({
    where: { storeId_provider: { storeId, provider: PosProvider.SQUARE } },
    create: {
      storeId,
      provider: PosProvider.SQUARE,
      status: PosConnectionStatus.PENDING,
      salesSyncFrom: new Date(),
    },
    update: {
      status: PosConnectionStatus.PENDING,
    },
  });
}

export async function saveSquareTokens(input: {
  storeId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  merchantId: string | null;
}) {
  const existing = await prisma.posConnection.findUnique({
    where: { storeId_provider: { storeId: input.storeId, provider: PosProvider.SQUARE } },
    select: { salesSyncFrom: true },
  });
  return prisma.posConnection.update({
    where: { storeId_provider: { storeId: input.storeId, provider: PosProvider.SQUARE } },
    data: {
      status: PosConnectionStatus.CONNECTED,
      encryptedAccessToken: encryptPosSecret(input.accessToken),
      encryptedRefreshToken: input.refreshToken ? encryptPosSecret(input.refreshToken) : null,
      tokenExpiresAt: input.expiresAt,
      merchantId: input.merchantId,
      ...(existing?.salesSyncFrom ? {} : { salesSyncFrom: new Date() }),
    },
  });
}

export async function updateSalesSyncFrom(connectionId: string, salesSyncFrom: Date) {
  return prisma.posConnection.update({
    where: { id: connectionId },
    data: { salesSyncFrom },
  });
}

export async function clearSquareConnection(storeId: string) {
  await prisma.posConnection.update({
    where: { storeId_provider: { storeId, provider: PosProvider.SQUARE } },
    data: {
      status: PosConnectionStatus.DISCONNECTED,
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      tokenExpiresAt: null,
      merchantId: null,
    },
  });
}

export function readConnectionTokens(connection: {
  encryptedAccessToken: string | null;
  encryptedRefreshToken: string | null;
}): { accessToken: string; refreshToken: string | null } {
  if (!connection.encryptedAccessToken) {
    throw new Error('POS connection is missing credentials.');
  }
  return {
    accessToken: decryptPosSecret(connection.encryptedAccessToken),
    refreshToken: connection.encryptedRefreshToken
      ? decryptPosSecret(connection.encryptedRefreshToken)
      : null,
  };
}

export async function touchConnectionSync(
  db: Prisma.TransactionClient | typeof prisma,
  connectionId: string,
  at: Date
) {
  await db.posConnection.update({
    where: { id: connectionId },
    data: { lastSyncedAt: at },
  });
}