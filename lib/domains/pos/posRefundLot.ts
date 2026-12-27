import type { InventoryLocation, Prisma } from '@prisma/client';
import { createLotOnReceive } from '@/lib/domains/inventory/lots';
import { movingAverageCostForStore } from '@/lib/domains/inventory/storeMovingAverageCost';
import { readScopedLocationOnHand, resolveOperationalWriteStoreContext } from '@/lib/domains/stores/operationalWriteStoreScope';

/** Restore a cost lot for refunded units in the refund store. Amount-only refunds skip this. */
export async function createPosRefundLot(input: {
  db: Prisma.TransactionClient;
  productId: string;
  location: InventoryLocation;
  qty: number;
  storeId?: string | null;
  receiveReferenceId: string;
  receiveTransactionId: string;
  priorOnHand: number;
  unitCostAtTime?: number;
}): Promise<{ unitCostAtTime: number }> {
  const writeCtx = await resolveOperationalWriteStoreContext(input.storeId);
  const unitCostAtTime =
    input.unitCostAtTime != null && input.unitCostAtTime >= 0
      ? input.unitCostAtTime
      : await movingAverageCostForStore(input.productId, writeCtx.storeScope, input.db);
  await createLotOnReceive(input.db, {
    productId: input.productId,
    location: input.location,
    qty: input.qty,
    priorOnHand: input.priorOnHand,
    unitCostAtTime,
    receiveReferenceId: input.receiveReferenceId,
    receiveTransactionId: input.receiveTransactionId,
    skipLock: true,
    storeId: input.storeId !== undefined ? input.storeId : writeCtx.storeId,
  });
  return { unitCostAtTime };
}

export async function readPosRefundPriorOnHand(input: {
  db: Prisma.TransactionClient;
  productId: string;
  location: InventoryLocation;
  storeId?: string | null;
}): Promise<number> {
  const writeCtx = await resolveOperationalWriteStoreContext(input.storeId);
  return readScopedLocationOnHand(input.db, input.productId, input.location, writeCtx.storeScope);
}
