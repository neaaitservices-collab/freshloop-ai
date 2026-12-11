import { PosProvider } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { resolveProductForExternalItem, upsertUnmatchedItem } from '@/lib/domains/pos/autoMatch';
import {
  getStoreSquareConnection,
  readConnectionTokens,
  saveSquareTokens,
} from '@/lib/domains/pos/connections';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import { advancePosSyncCursorIfClean } from '@/lib/domains/pos/syncSquareCursor';
import { createSquareAdapter } from '@/lib/domains/pos/square/adapter';

export async function syncSquareConnectionForStore(input: {
  storeId: string;
  staffId: string;
}): Promise<{
  posted: number;
  skippedUnmatched: number;
  alreadyPosted: number;
  refunds: number;
  amountOnlyRefunds: number;
  failed: { externalOrderId: string; externalLineId: string; message: string }[];
}> {
  const connection = await getStoreSquareConnection(input.storeId);
  if (!connection || connection.status !== 'CONNECTED' || !connection.encryptedAccessToken) {
    throw new Error('Square is not connected for this store.');
  }

  const tokens = readConnectionTokens(connection);
  const skuByExternal = new Map<string, { sku: string | null; barcode: string | null; name: string }>();

  const adapter = createSquareAdapter({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    storeId: input.storeId,
    resolveProduct: async (externalItemId) => {
      const meta = skuByExternal.get(externalItemId);
      return resolveProductForExternalItem(prisma, {
        connectionId: connection.id,
        externalItemId,
        sku: meta?.sku ?? null,
        barcode: meta?.barcode ?? null,
      });
    },
  });

  const refreshed = await adapter.refreshAccessToken();
  if (
    refreshed.accessToken !== tokens.accessToken ||
    refreshed.refreshToken !== tokens.refreshToken ||
    refreshed.expiresAt
  ) {
    await saveSquareTokens({
      storeId: input.storeId,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresAt: refreshed.expiresAt,
      merchantId: connection.merchantId,
    });
    tokens.accessToken = refreshed.accessToken;
    tokens.refreshToken = refreshed.refreshToken;
  }

  const catalog = await adapter.listCatalogItems();
  for (const item of catalog) {
    skuByExternal.set(item.externalItemId, {
      sku: item.sku,
      barcode: item.barcode,
      name: item.name,
    });
    const productId = await resolveProductForExternalItem(prisma, {
      connectionId: connection.id,
      externalItemId: item.externalItemId,
      sku: item.sku,
      barcode: item.barcode,
    });
    await prisma.$transaction(async (db) => {
      await upsertUnmatchedItem(db, {
        connectionId: connection.id,
        externalItemId: item.externalItemId,
        name: item.name,
        sku: item.sku,
        productId,
      });
    });
  }

  const until = new Date();
  const since = connection.lastSyncedAt ? new Date(connection.lastSyncedAt) : new Date(until.getTime() - 30 * 86400000);
  const sales = await adapter.fetchSales({ since, until });
  const hydrated = await Promise.all(
    sales.map(async (sale) => {
      const meta = skuByExternal.get(sale.externalItemId);
      const productId =
        sale.productId ??
        (await resolveProductForExternalItem(prisma, {
          connectionId: connection.id,
          externalItemId: sale.externalItemId,
          sku: meta?.sku ?? null,
          barcode: meta?.barcode ?? null,
        }));
      return { ...sale, productId };
    })
  );

  const result = await postPosSales({
    connectionId: connection.id,
    provider: PosProvider.SQUARE,
    storeId: input.storeId,
    staffId: input.staffId,
    sales: hydrated,
  });

  await advancePosSyncCursorIfClean({
    db: prisma,
    connectionId: connection.id,
    until,
    failedCount: result.failed.length,
  });
  return result;
}