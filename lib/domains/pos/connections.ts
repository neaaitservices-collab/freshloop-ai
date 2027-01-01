import { PosConnectionStatus, PosProvider, type Prisma } from '@prisma/client';
import { prisma, prismaErrorCode } from '@/lib/db/prisma';
import { decryptPosSecret, encryptPosSecret } from '@/lib/domains/pos/tokenCrypto';
import { callerStoreId } from '@/lib/domains/inventory/saleStoreScope';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';

const POS_CONNECTION_PRE_SYNC_ERROR_SELECT = {
  id: true,
  storeId: true,
  provider: true,
  status: true,
  encryptedAccessToken: true,
  encryptedRefreshToken: true,
  tokenExpiresAt: true,
  merchantId: true,
  lastSyncedAt: true,
  salesSyncFrom: true,
  createdAt: true,
  updatedAt: true,
} as const;

function isMissingPosConnectionSyncErrorColumn(error: unknown): boolean {
  return prismaErrorCode(error) === 'P2022';
}

function withAbsentSyncErrorFields<T extends object>(
  row: T
): T & { lastSyncError: null; lastSyncErrorAt: null } {
  return { ...row, lastSyncError: null, lastSyncErrorAt: null };
}

export async function getStoreSquareConnection(storeId: string) {
  try {
    return await prisma.posConnection.findUnique({
      where: { storeId_provider: { storeId, provider: PosProvider.SQUARE } },
    });
  } catch (error) {
    if (!isMissingPosConnectionSyncErrorColumn(error)) throw error;
    const row = await prisma.posConnection.findUnique({
      where: { storeId_provider: { storeId, provider: PosProvider.SQUARE } },
      select: POS_CONNECTION_PRE_SYNC_ERROR_SELECT,
    });
    return row ? withAbsentSyncErrorFields(row) : null;
  }
}

export async function getCallerSquareConnection(db: typeof prisma = prisma) {
  const scope = await getOperationalStoreForRequest();
  const storeId = scope.multiStore ? scope.storeId : await callerStoreId(db);
  return getStoreSquareConnection(storeId);
}

export async function upsertPendingSquareConnection(storeId: string) {
  const args = {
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
  } as const;
  try {
    return await prisma.posConnection.upsert(args);
  } catch (error) {
    if (!isMissingPosConnectionSyncErrorColumn(error)) throw error;
    const row = await prisma.posConnection.upsert({
      ...args,
      select: POS_CONNECTION_PRE_SYNC_ERROR_SELECT,
    });
    return withAbsentSyncErrorFields(row);
  }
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
  const where = { storeId_provider: { storeId: input.storeId, provider: PosProvider.SQUARE } };
  const data = {
    status: PosConnectionStatus.CONNECTED,
    encryptedAccessToken: encryptPosSecret(input.accessToken),
    encryptedRefreshToken: input.refreshToken ? encryptPosSecret(input.refreshToken) : null,
    tokenExpiresAt: input.expiresAt,
    merchantId: input.merchantId,
    lastSyncError: null,
    lastSyncErrorAt: null,
    ...(existing?.salesSyncFrom ? {} : { salesSyncFrom: new Date() }),
  };
  try {
    return await prisma.posConnection.update({ where, data });
  } catch (error) {
    if (!isMissingPosConnectionSyncErrorColumn(error)) throw error;
    const { lastSyncError: _lastSyncError, lastSyncErrorAt: _lastSyncErrorAt, ...legacyData } = data;
    const row = await prisma.posConnection.update({
      where,
      data: legacyData,
      select: POS_CONNECTION_PRE_SYNC_ERROR_SELECT,
    });
    return withAbsentSyncErrorFields(row);
  }
}

export async function updateSalesSyncFrom(connectionId: string, salesSyncFrom: Date) {
  try {
    return await prisma.posConnection.update({
      where: { id: connectionId },
      data: { salesSyncFrom },
    });
  } catch (error) {
    if (!isMissingPosConnectionSyncErrorColumn(error)) throw error;
    const row = await prisma.posConnection.update({
      where: { id: connectionId },
      data: { salesSyncFrom },
      select: POS_CONNECTION_PRE_SYNC_ERROR_SELECT,
    });
    return withAbsentSyncErrorFields(row);
  }
}

export async function clearSquareConnection(storeId: string) {
  const where = { storeId_provider: { storeId, provider: PosProvider.SQUARE } };
  const data = {
    status: PosConnectionStatus.DISCONNECTED,
    encryptedAccessToken: null,
    encryptedRefreshToken: null,
    tokenExpiresAt: null,
    merchantId: null,
    lastSyncError: null,
    lastSyncErrorAt: null,
  };
  try {
    await prisma.posConnection.update({ where, data });
  } catch (error) {
    if (!isMissingPosConnectionSyncErrorColumn(error)) throw error;
    const { lastSyncError: _lastSyncError, lastSyncErrorAt: _lastSyncErrorAt, ...legacyData } = data;
    await prisma.posConnection.update({
      where,
      data: legacyData,
      select: POS_CONNECTION_PRE_SYNC_ERROR_SELECT,
    });
  }
}

export async function recordSquareSyncError(connectionId: string, message: string, at: Date = new Date()) {
  try {
    await prisma.posConnection.update({
      where: { id: connectionId },
      data: { lastSyncError: message, lastSyncErrorAt: at },
    });
  } catch (error) {
    if (isMissingPosConnectionSyncErrorColumn(error)) return;
    throw error;
  }
}

export async function clearSquareSyncError(connectionId: string) {
  try {
    await prisma.posConnection.update({
      where: { id: connectionId },
      data: { lastSyncError: null, lastSyncErrorAt: null },
    });
  } catch (error) {
    if (isMissingPosConnectionSyncErrorColumn(error)) return;
    throw error;
  }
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
  try {
    await db.posConnection.update({
      where: { id: connectionId },
      data: { lastSyncedAt: at },
    });
  } catch (error) {
    if (!isMissingPosConnectionSyncErrorColumn(error)) throw error;
    await db.posConnection.update({
      where: { id: connectionId },
      data: { lastSyncedAt: at },
      select: POS_CONNECTION_PRE_SYNC_ERROR_SELECT,
    });
  }
}
