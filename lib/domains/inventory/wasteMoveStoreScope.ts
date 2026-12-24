import type { InventoryLocation } from '@prisma/client';
import {
  excludeVolumetricScrapFromStock,
  getCurrentStock,
  InventoryLedgerError,
} from '@/lib/domains/inventory/ledger';
import type { LotTx } from '@/lib/domains/inventory/lots';
import { lockProductInventory } from '@/lib/domains/inventory/lots';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';

export type WasteWriteStoreContext = {
  storeId: string | undefined;
  storeScope: OperationalStoreScope | undefined;
};

export async function resolveWasteWriteStoreContext(): Promise<WasteWriteStoreContext> {
  const requestScope = await getOperationalStoreForRequest();
  if (!requestScope.multiStore) {
    return { storeId: (await storeIdForWrite()) ?? undefined, storeScope: undefined };
  }
  const storeId = (await storeIdForWrite()) ?? requestScope.storeId;
  const storeScope = scopeForStoreId(storeId, requestScope);
  return { storeId: storeId ?? undefined, storeScope };
}

async function readScopedLocationOnHand(
  tx: LotTx,
  productId: string,
  location: InventoryLocation,
  storeScope: OperationalStoreScope | undefined
): Promise<number> {
  if (!storeScope?.multiStore) {
    return getCurrentStock(productId, location, tx);
  }
  const storeFilter = operationalStoreWhere(storeScope);
  const aggregation = await tx.inventoryTransaction.aggregate({
    where: {
      AND: [
        excludeVolumetricScrapFromStock(),
        ...(storeFilter ? [storeFilter] : []),
        {
          productId: productId.trim(),
          OR: [
            { toLocation: location, qtyChange: { gt: 0 } },
            { fromLocation: location, qtyChange: { lt: 0 } },
          ],
        },
      ],
    },
    _sum: { qtyChange: true },
  });
  return Number((aggregation._sum.qtyChange ?? 0).toFixed(4));
}

function explicitMoveQuantity(
  quantity: number,
  onHand: number,
  shelf: 'floor' | 'production'
): number {
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  const qty = Number(quantity.toFixed(4));
  const available = Number(onHand.toFixed(4));
  if (!(qty > 0)) {
    throw new InventoryLedgerError(
      'Quantity must be a positive number.',
      'INVALID_MOVE_QTY',
      400
    );
  }
  if (qty > available) {
    const where = shelf === 'floor' ? 'on the floor' : 'in production';
    throw new InventoryLedgerError(
      `Quantity ${qty} is more than the ${available} ${where}.`,
      'QTY_OVER_ON_HAND',
      409
    );
  }
  return qty;
}

/** Lock product inventory and cap waste qty by store-scoped on-hand in multi-store mode. */
export async function readLockedWasteMoveQuantity(
  tx: LotTx,
  productId: string,
  location: InventoryLocation,
  quantity: number,
  shelf: 'floor' | 'production',
  emptyMessage: string,
  storeScope: OperationalStoreScope | undefined
): Promise<number> {
  await lockProductInventory(tx, productId, location);
  const onHand = await readScopedLocationOnHand(tx, productId, location, storeScope);
  if (!(onHand > 0)) throw new Error(emptyMessage);
  return explicitMoveQuantity(quantity, onHand, shelf);
}