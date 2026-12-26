import type { Prisma, PrismaClient } from '@prisma/client';
import { getMovingAverageCost } from '@/lib/domains/inventory/ledger';
import { getStoreScopedMovingAverageCost } from '@/lib/domains/inventory/countSessions/countStoreCost';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';

type Db = Prisma.TransactionClient | PrismaClient;

export { getStoreScopedMovingAverageCost };

/** Unscoped MAC unless the caller is in multi-store mode. */
export async function movingAverageCostForStore(
  productId: string,
  storeScope: OperationalStoreScope | undefined,
  client?: Db
): Promise<number> {
  if (storeScope?.multiStore) {
    return getStoreScopedMovingAverageCost(productId, storeScope, client);
  }
  return getMovingAverageCost(productId, client);
}

/** Same fallback order as catalog merge: positive MAC, then catalog standard cost, then 0. */
export async function catalogMergeUnitCostForStore(
  productId: string,
  fallback: number | null,
  storeScope: OperationalStoreScope | undefined,
  client: Db
): Promise<number> {
  try {
    const mac = await movingAverageCostForStore(productId, storeScope, client);
    if (mac > 0) return Number(mac.toFixed(4));
  } catch {
    /* use fallback */
  }
  if (fallback && fallback > 0) return Number(fallback.toFixed(4));
  return 0;
}
