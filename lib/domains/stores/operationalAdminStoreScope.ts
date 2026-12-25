import type { Prisma } from '@prisma/client';
import { excludeVolumetricScrapFromStock, getCurrentStock } from '@/lib/domains/inventory/ledger';
import type { LotTx } from '@/lib/domains/inventory/lots';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';

type DbClient = LotTx | Prisma.TransactionClient;

/** Per-store scopes for catalog-wide writes when two or more stores exist. */
export async function listStoresForCatalogWrite(
  tx: DbClient
): Promise<Array<{ storeId: string; scope: OperationalStoreScope }>> {
  const stores = await tx.store.findMany({
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (stores.length < 2) return [];
  const base = await getOperationalStoreForRequest();
  return stores.map((row) => ({
    storeId: row.id,
    scope: scopeForStoreId(row.id, base),
  }));
}

/** All-location on-hand for one operational store (excludes volumetric scrap). */
export async function readScopedProductOnHand(
  client: DbClient,
  productId: string,
  storeScope: OperationalStoreScope
): Promise<number> {
  if (!storeScope.multiStore) {
    return getCurrentStock(productId, undefined, client);
  }
  const storeFilter = operationalStoreWhere(storeScope);
  const aggregation = await client.inventoryTransaction.aggregate({
    where: {
      AND: [
        excludeVolumetricScrapFromStock(),
        ...(storeFilter ? [storeFilter] : []),
        { productId: productId.trim() },
      ],
    },
    _sum: { qtyChange: true },
  });
  return Number((aggregation._sum.qtyChange ?? 0).toFixed(4));
}

export function statsScopeForOperational(scope: OperationalStoreScope): StatsStoreScope | undefined {
  if (!scope.multiStore) return undefined;
  return { kind: 'store', storeId: scope.storeId, isDefaultStore: scope.isDefaultStore };
}

export function storeCacheKeyPart(scope: OperationalStoreScope): string {
  if (!scope.multiStore) return '';
  return `|store:${scope.storeId}`;
}