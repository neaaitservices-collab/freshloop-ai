import { TransactionType, type Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import {
  excludeCatalogMergeFromMacReceive,
  InventoryLedgerError,
} from '@/lib/domains/inventory/ledger';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

type Db = Prisma.TransactionClient | PrismaClient;

const MAC_TIME_ORDER = [{ timestamp: 'asc' as const }, { id: 'asc' as const }];

function weightedUnitCost(
  logs: ReadonlyArray<{ qtyChange: number; unitCostAtTime: number }>,
  includeZeroCost: boolean
): number | null {
  let totalCost = 0;
  let totalQty = 0;
  for (const log of logs) {
    if (!(log.qtyChange > 0)) continue;
    if (includeZeroCost) {
      if (log.unitCostAtTime < 0) continue;
    } else if (!(log.unitCostAtTime > 0)) continue;
    totalCost += log.qtyChange * log.unitCostAtTime;
    totalQty += log.qtyChange;
  }
  if (!(totalQty > 0)) return null;
  return Number((totalCost / totalQty).toFixed(4));
}

/**
 * Store-filtered MAC for count snapshots. Same formula and fallback order as getMovingAverageCost.
 */
export async function getStoreScopedMovingAverageCost(
  productId: string,
  storeScope: OperationalStoreScope | undefined,
  client: Db = prisma as PrismaClient
): Promise<number> {
  if (!productId || typeof productId !== 'string' || !productId.trim()) {
    throw new InventoryLedgerError(
      'A valid productId is required to calculate moving average cost.',
      'INVALID_PRODUCT_ID',
      400
    );
  }

  const normalizedProductId = productId.trim();

  const storeFilter = operationalStoreWhere(storeScope);
  const receiveLogs = await client.inventoryTransaction.findMany({
    where: {
      AND: [
        ...(storeFilter ? [storeFilter] : []),
        {
          productId: normalizedProductId,
          transactionType: TransactionType.Receive,
          qtyChange: { gt: 0 },
          ...excludeCatalogMergeFromMacReceive(),
        },
      ],
    },
    select: {
      qtyChange: true,
      unitCostAtTime: true,
    },
    orderBy: MAC_TIME_ORDER,
  });

  const receiveMac = weightedUnitCost(receiveLogs, true);
  if (receiveMac != null) return receiveMac;

  const positiveInflows = await client.inventoryTransaction.findMany({
    where: {
      AND: [
        ...(storeFilter ? [storeFilter] : []),
        {
          productId: normalizedProductId,
          qtyChange: { gt: 0 },
          unitCostAtTime: { gt: 0 },
        },
      ],
    },
    select: {
      qtyChange: true,
      unitCostAtTime: true,
    },
    orderBy: MAC_TIME_ORDER,
  });

  const inflowMac = weightedUnitCost(positiveInflows, false);
  if (inflowMac != null) return inflowMac;

  const product = await client.product.findUnique({
    where: { id: normalizedProductId },
    select: { id: true, standardCost: true },
  });

  if (!product) {
    throw new InventoryLedgerError(
      `Product "${normalizedProductId}" does not exist in catalog.`,
      'PRODUCT_NOT_FOUND',
      404
    );
  }

  return Number((product.standardCost ?? 0).toFixed(4));
}