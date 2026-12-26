import { InventoryLocation } from '@prisma/client';
import { getCurrentStock, prisma } from '@/lib/domains/inventory/ledger';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { readScopedLocationOnHand } from '@/lib/domains/stores/operationalWriteStoreScope';

/** Remote DB lot rebuild can exceed Prisma's default 5s interactive tx timeout. */
const REBUILD_LOTS_TX = { maxWait: 15_000, timeout: 30_000 } as const;

const LOT_LOCATIONS: InventoryLocation[] = [
  InventoryLocation.Retail_Floor,
  InventoryLocation.Kitchen_Prep,
  InventoryLocation.Deli_Grab_N_Go,
  InventoryLocation.Main_Storage,
];

type RebuildTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

function scopeForRebuildStore(
  storeId: string,
  defaultStoreId: string
): OperationalStoreScope {
  return {
    storeId,
    defaultStoreId,
    isDefaultStore: storeId === defaultStoreId,
    multiStore: true,
  };
}

async function createSyntheticLotsForProduct(
  tx: RebuildTx,
  product: { id: string; standardCost: number | null },
  storeScope: OperationalStoreScope | undefined,
  storeId: string | undefined
): Promise<number> {
  let count = 0;
  const storeFilter = operationalStoreWhere(storeScope);
  for (const location of LOT_LOCATIONS) {
    const qty = storeScope?.multiStore
      ? await readScopedLocationOnHand(tx, product.id, location, storeScope)
      : await getCurrentStock(product.id, location);
    if (!(qty > 0)) continue;
    const latestReceive = await tx.inventoryTransaction.findFirst({
      where: storeFilter
        ? {
            AND: [
              {
                productId: product.id,
                toLocation: location,
                qtyChange: { gt: 0 },
              },
              storeFilter,
            ],
          }
        : {
            productId: product.id,
            toLocation: location,
            qtyChange: { gt: 0 },
          },
      orderBy: { timestamp: 'desc' },
      select: {
        unitCostAtTime: true,
        expirationDate: true,
        referenceId: true,
        id: true,
      },
    });
    await createLotOnReceive(tx, {
      productId: product.id,
      location,
      qty,
      unitCostAtTime: latestReceive?.unitCostAtTime ?? product.standardCost ?? 0,
      expirationDate: latestReceive?.expirationDate ?? null,
      receiveReferenceId: latestReceive?.referenceId ?? 'LEDGER-REBUILD',
      receiveTransactionId: latestReceive?.id ?? null,
      ...(storeId !== undefined ? { storeId } : {}),
    });
    count += 1;
  }
  return count;
}

/**
 * Rebuild lot rows from current ledger balances (one synthetic lot per product/location).
 * Deletes and recreates lots for the requested products only, each product in its own transaction.
 * Pass `allProducts` for a full catalog repair (seed / migration). A call with no scope does nothing.
 * Multi-store rebuilds each store separately and never deletes another store's lots.
 */
export async function rebuildLotsFromLedger(options?: {
  productIds?: string[];
  allProducts?: boolean;
}): Promise<{ lotsCreated: number }> {
  const productIds = (options?.productIds ?? []).map((id) => id.trim()).filter(Boolean);
  if (!options?.allProducts && productIds.length === 0) {
    throw new Error('rebuildLotsFromLedger requires productIds or allProducts: true.');
  }

  const products = await prisma.product.findMany({
    where: productIds.length > 0 ? { id: { in: productIds } } : undefined,
    select: { id: true, standardCost: true },
  });
  const stores = await prisma.store.findMany({
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  let lotsCreated = 0;

  for (const product of products) {
    const created = await prisma.$transaction(async (tx) => {
      if (stores.length < 2) {
        await tx.inventoryLot.deleteMany({ where: { productId: product.id } });
        return createSyntheticLotsForProduct(tx, product, undefined, undefined);
      }

      const defaultStoreId = stores[0]!.id;
      let count = 0;
      for (const store of stores) {
        const storeScope = scopeForRebuildStore(store.id, defaultStoreId);
        const storeFilter = operationalStoreWhere(storeScope);
        await tx.inventoryLot.deleteMany({
          where: storeFilter
            ? { AND: [{ productId: product.id }, storeFilter] }
            : { productId: product.id },
        });
        count += await createSyntheticLotsForProduct(tx, product, storeScope, store.id);
      }
      return count;
    }, REBUILD_LOTS_TX);
    lotsCreated += created;
  }

  return { lotsCreated };
}
