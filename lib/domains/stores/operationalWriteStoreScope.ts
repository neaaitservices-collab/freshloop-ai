import type { InventoryLocation, PrismaClient } from '@prisma/client';
import {
  excludeVolumetricScrapFromStock,
  getCurrentStock,
  readShelfOnHandPair,
  VOLUMETRIC_SCRAP_REF_PREFIX,
} from '@/lib/domains/inventory/ledger';
import {
  consumeLotsFifo,
  createLotOnReceive,
  lockProductInventory,
  readLocationOnHand,
  transferLotsFifo,
  type LotAllocation,
  type LotTx,
} from '@/lib/domains/inventory/lots';
import { planTransferLotReconciliation } from '@/lib/domains/inventory/negativeStockReconcile';
import { ProductionBatchStateError } from '@/lib/domains/manufacturing/productionBatchLifecycle';
import { ReceivingDeliveryConflict } from '@/lib/domains/receiving/deliveryIdentity';
import { scopeForStoreId } from '@/lib/domains/stores/ledgerStoreScope';
import {
  operationalStoreSql,
  operationalStoreWhere,
} from '@/lib/domains/stores/operationalStorePredicate';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';

export type OperationalWriteStoreContext = {
  storeId: string | undefined;
  storeScope: OperationalStoreScope | undefined;
  requestScope: OperationalStoreScope;
};

export async function resolveOperationalWriteStoreContext(
  explicitStoreId?: string | null
): Promise<OperationalWriteStoreContext> {
  const requestScope = await getOperationalStoreForRequest();
  if (!requestScope.multiStore) {
    return {
      storeId: (await storeIdForWrite()) ?? undefined,
      storeScope: undefined,
      requestScope,
    };
  }
  const trimmed = explicitStoreId?.trim();
  const storeId = trimmed || (await storeIdForWrite()) || requestScope.storeId;
  const storeScope = scopeForStoreId(storeId, requestScope);
  return { storeId: storeId ?? undefined, storeScope, requestScope };
}

export function operationalStoreOwnsRow(
  rowStoreId: string | null,
  scope: OperationalStoreScope
): boolean {
  if (!scope.multiStore) return true;
  if (rowStoreId === null) return scope.isDefaultStore;
  return rowStoreId === scope.storeId;
}

export function assertProductionBatchInStore(
  operationStoreId: string | null | undefined,
  scope: OperationalStoreScope
): void {
  if (!scope.multiStore) return;
  if (!operationalStoreOwnsRow(operationStoreId ?? null, scope)) {
    throw new ProductionBatchStateError('Production batch was not found.', 'BATCH_NOT_FOUND', 404);
  }
}

export const DELIVERY_ID_ALREADY_RECORDED_ERROR =
  'This delivery id is already recorded. Existing ledger history was not changed, and this post was not applied.';

export function assertReceivingDeliveryOwnedByWriteStore(
  deliveryStoreId: string | null | undefined,
  writeScope: OperationalStoreScope | undefined
): void {
  if (!writeScope?.multiStore) return;
  if (!operationalStoreOwnsRow(deliveryStoreId ?? null, writeScope)) {
    throw new ReceivingDeliveryConflict(DELIVERY_ID_ALREADY_RECORDED_ERROR);
  }
}

type DbClient = LotTx | PrismaClient;

export async function readScopedLocationOnHand(
  client: DbClient,
  productId: string,
  location: InventoryLocation,
  storeScope: OperationalStoreScope | undefined
): Promise<number> {
  if (!storeScope?.multiStore) {
    return getCurrentStock(productId, location, client);
  }
  const storeFilter = operationalStoreWhere(storeScope);
  const aggregation = await client.inventoryTransaction.aggregate({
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

export async function readScopedShelfOnHandPair(
  client: DbClient,
  productId: string,
  storeScope: OperationalStoreScope | undefined
): Promise<{ floor: number; deli: number }> {
  if (!storeScope?.multiStore) {
    return readShelfOnHandPair(productId, client);
  }
  const storeSql = operationalStoreSql(storeScope, 't');
  const rows = await client.$queryRaw<Array<{ floor: number; deli: number }>>`
    SELECT
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS floor,
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Deli_Grab_N_Go'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Deli_Grab_N_Go'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS deli
    FROM "Inventory_Transactions" t
    WHERE t."Product_ID" = ${productId.trim()}
      ${storeSql}
      AND (
        t."Reference_ID" IS NULL
        OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`}
      )
  `;
  const row = rows[0];
  return {
    floor: Number((row?.floor ?? 0).toFixed(4)),
    deli: Number((row?.deli ?? 0).toFixed(4)),
  };
}

export async function readScopedFloorOnHandByProduct(
  tx: LotTx,
  productIds: string[],
  storeScope: OperationalStoreScope | undefined
): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  if (!storeScope?.multiStore) {
    const priorFloorSums = await tx.inventoryTransaction.groupBy({
      by: ['productId'],
      where: {
        AND: [
          excludeVolumetricScrapFromStock(),
          {
            productId: { in: productIds },
            OR: [
              { toLocation: 'Retail_Floor', qtyChange: { gt: 0 } },
              { fromLocation: 'Retail_Floor', qtyChange: { lt: 0 } },
            ],
          },
        ],
      },
      _sum: { qtyChange: true },
    });
    return new Map(
      priorFloorSums.map((row) => [
        row.productId,
        Number((row._sum.qtyChange ?? 0).toFixed(4)),
      ])
    );
  }
  const storeFilter = operationalStoreWhere(storeScope);
  const priorFloorSums = await tx.inventoryTransaction.groupBy({
    by: ['productId'],
    where: {
      AND: [
        excludeVolumetricScrapFromStock(),
        ...(storeFilter ? [storeFilter] : []),
        {
          productId: { in: productIds },
          OR: [
            { toLocation: 'Retail_Floor', qtyChange: { gt: 0 } },
            { fromLocation: 'Retail_Floor', qtyChange: { lt: 0 } },
          ],
        },
      ],
    },
    _sum: { qtyChange: true },
  });
  return new Map(
    priorFloorSums.map((row) => [row.productId, Number((row._sum.qtyChange ?? 0).toFixed(4))])
  );
}

export async function transferLotsFifoForStore(
  tx: LotTx,
  input: {
    productId: string;
    fromLocation: InventoryLocation;
    toLocation: InventoryLocation;
    qty: number;
    receiveReferenceId?: string;
    unitCost?: number;
    excludeExpired?: boolean;
    destinationDepartment?: import('@prisma/client').Department | null;
    fromDepartment?: import('@prisma/client').Department;
    catalogDepartment?: import('@prisma/client').Department;
  },
  storeScope: OperationalStoreScope | undefined
): Promise<LotAllocation[]> {
  if (!storeScope?.multiStore) {
    return transferLotsFifo(tx, input);
  }
  const allocations = await consumeLotsFifo(tx, {
    productId: input.productId,
    location: input.fromLocation,
    qty: input.qty,
    unitCost: input.unitCost,
    excludeExpired: input.excludeExpired,
    storeScope,
    ...(input.fromDepartment
      ? {
          department: input.fromDepartment,
          catalogDepartment: input.catalogDepartment,
        }
      : {}),
  });
  await lockProductInventory(tx, input.productId, input.toLocation);
  const priorToOnHand = await readLocationOnHand(tx, input.productId, input.toLocation, storeScope);
  const planned = planTransferLotReconciliation({ allocations, priorToOnHand });
  for (const alloc of planned) {
    await createLotOnReceive(tx, {
      productId: input.productId,
      location: input.toLocation,
      qty: alloc.qty,
      priorOnHand: alloc.absorbed > 0 ? -alloc.absorbed : 0,
      unitCostAtTime: alloc.unitCost,
      expirationDate: alloc.expirationDate,
      receivedAt: alloc.receivedAt,
      receiveReferenceId: input.receiveReferenceId ?? `XFER-${alloc.lotId.slice(0, 8)}`,
      skipLock: true,
      storeId: storeScope?.multiStore ? storeScope.storeId : undefined,
      ...(input.destinationDepartment !== undefined
        ? { department: input.destinationDepartment }
        : {}),
    });
  }
  return allocations;
}