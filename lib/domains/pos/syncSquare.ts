import { PosProvider } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { PosAdapter } from '@/lib/domains/pos/adapter';
import { resolveProductForExternalItem, upsertUnmatchedItem } from '@/lib/domains/pos/autoMatch';
import {
  probePosItemMatchBundleColumn,
  readPosItemMatchLink,
} from '@/lib/domains/pos/posItemMatchBundle';
import {
  clearSquareSyncError,
  getStoreSquareConnection,
  readConnectionTokens,
  recordSquareSyncError,
  saveSquareTokens,
} from '@/lib/domains/pos/connections';
import { isReadableExternalName } from '@/lib/domains/pos/externalName';
import { postPosSales } from '@/lib/domains/pos/postPosSale';
import { advancePosSyncCursorIfClean } from '@/lib/domains/pos/syncSquareCursor';
import { filterPosSalesBySyncFrom } from '@/lib/domains/pos/salesSyncCutoff';
import { computeSyncSince } from '@/lib/domains/pos/syncWindow';
import { createSquareAdapter } from '@/lib/domains/pos/square/adapter';
import { sanitizePosSyncError } from '@/lib/domains/pos/syncError';

export async function syncSquareConnectionForStore(input: {
  storeId: string;
  staffId: string;
  lookbackMs?: number;
  sinceOverride?: Date;
  advanceCursor?: boolean;
  adapterOverride?: PosAdapter;
}): Promise<{
  posted: number;
  skippedUnmatched: number;
  alreadyPosted: number;
  refunds: number;
  amountOnlyRefunds: number;
  skippedBeforeCutoff: number;
  failed: { externalOrderId: string; externalLineId: string; message: string }[];
}> {
  const connection = await getStoreSquareConnection(input.storeId);
  if (!connection || connection.status !== 'CONNECTED' || !connection.encryptedAccessToken) {
    throw new Error('Square is not connected for this store.');
  }

  const tokens = readConnectionTokens(connection);
  const bundleColumnAvailable = await probePosItemMatchBundleColumn();
  const skuByExternal = new Map<string, { sku: string | null; barcode: string | null; name: string }>();

  const adapter =
    input.adapterOverride ??
    createSquareAdapter({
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
          bundleColumnAvailable,
        });
      },
    });

  try {
    if (!input.adapterOverride) {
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
        bundleColumnAvailable,
      });
      await prisma.$transaction(async (db) => {
        await upsertUnmatchedItem(db, {
          connectionId: connection.id,
          externalItemId: item.externalItemId,
          name: item.name,
          sku: item.sku,
          productId,
          bundleColumnAvailable,
        });
      });
    }

    const until = new Date();
    const since =
      input.sinceOverride ??
      computeSyncSince({
        lastSyncedAt: connection.lastSyncedAt,
        now: until,
        lookbackMs: input.lookbackMs,
      });
    const sales = await adapter.fetchSales({ since, until });
    const { kept: salesInWindow, skippedBeforeCutoff } = filterPosSalesBySyncFrom(
      sales,
      connection.salesSyncFrom
    );
    const hydrated = await Promise.all(
      salesInWindow.map(async (sale) => {
        const meta = skuByExternal.get(sale.externalItemId);
        const matchLink = await readPosItemMatchLink(prisma, {
          connectionId: connection.id,
          externalItemId: sale.externalItemId,
          bundleColumnAvailable,
        });
        const bundleId = matchLink?.bundleId ?? sale.bundleId ?? null;
        const productId = bundleId
          ? null
          : (sale.productId ??
            (await resolveProductForExternalItem(prisma, {
              connectionId: connection.id,
              externalItemId: sale.externalItemId,
              sku: meta?.sku ?? null,
              barcode: meta?.barcode ?? null,
              bundleColumnAvailable,
            })));
        let externalItemName = sale.externalItemName;
        if (!isReadableExternalName(externalItemName, sale.externalItemId)) {
          const catalogName = meta?.name;
          if (isReadableExternalName(catalogName, sale.externalItemId)) {
            externalItemName = catalogName;
          }
        }
        return {
          ...sale,
          productId,
          bundleId,
          ...(isReadableExternalName(externalItemName, sale.externalItemId)
            ? { externalItemName: externalItemName!.trim() }
            : {}),
        };
      })
    );

    const result = await postPosSales({
      connectionId: connection.id,
      provider: PosProvider.SQUARE,
      storeId: input.storeId,
      staffId: input.staffId,
      sales: hydrated,
      allowNegativeStock: true,
    });

    const advanceCursor = input.advanceCursor !== false;
    if (advanceCursor) {
      await advancePosSyncCursorIfClean({
        db: prisma,
        connectionId: connection.id,
        until,
        failedCount: result.failed.length,
      });
    }
    if (result.failed.length === 0) {
      await clearSquareSyncError(connection.id);
    }
    return { ...result, skippedBeforeCutoff };
  } catch (error) {
    try {
      await recordSquareSyncError(connection.id, sanitizePosSyncError(error));
    } catch {
      // Keep the original sync failure visible to the caller.
    }
    throw error;
  }
}