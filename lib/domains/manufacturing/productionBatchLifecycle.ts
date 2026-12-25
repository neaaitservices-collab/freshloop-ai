import { storeIdForWrite } from "@/lib/domains/stores/storeStamp";
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';
import { assertProductionBatchInStore } from '@/lib/domains/stores/operationalWriteStoreScope';
import { ManufacturingOperationStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { InventoryLedgerError } from '@/lib/domains/inventory/ledger';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';
import { manufacturingBatchReferenceId } from '@/lib/domains/manufacturing/batchReference';
import { type ManufacturingPayloadInput } from '@/lib/domains/manufacturing/manufacturingPayload';
import { manufacturingPayloadHash } from '@/lib/domains/manufacturing/manufacturingPayloadHash';

export class ProductionBatchStateError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code: string, statusCode: number) {
    super(message);
    this.name = 'ProductionBatchStateError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export async function startProductionBatch(input: {
  operationId: string;
  recipeId: string;
  staffId: string;
}): Promise<{ operationId: string; batchReferenceId: string; status: ManufacturingOperationStatus }> {
  const operationId = input.operationId.trim();
  const recipeId = input.recipeId.trim();
  const recipe = await prisma.recipe.findUnique({
    where: { id: recipeId },
    select: { id: true, outputProductId: true },
  });
  if (!recipe) {
    throw new ProductionBatchStateError('Recipe not found', 'RECIPE_NOT_FOUND', 404);
  }
  const batchReferenceId = manufacturingBatchReferenceId(operationId);
  try {
    const row = await prisma.manufacturingOperation.create({
      data: {
        storeId: (await storeIdForWrite()) ?? undefined,
        id: operationId,
        payloadHash: '',
        batchReferenceId,
        status: ManufacturingOperationStatus.draft,
        recipeId: recipe.id,
        outputProductId: recipe.outputProductId,
        staffId: input.staffId.trim(),
        response: { phase: 'draft' },
      },
      select: { id: true, batchReferenceId: true, status: true },
    });
    return {
      operationId: row.id,
      batchReferenceId: row.batchReferenceId,
      status: row.status,
    };
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      const requestScope = await getOperationalStoreForRequest();
      const existing = await prisma.manufacturingOperation.findUnique({
        where: { id: operationId },
        select: { id: true, batchReferenceId: true, status: true, storeId: true },
      });
      if (existing) {
        assertProductionBatchInStore(existing.storeId, requestScope);
        return {
          operationId: existing.id,
          batchReferenceId: existing.batchReferenceId,
          status: existing.status,
        };
      }
    }
    throw error;
  }
}

export async function confirmProductionBatch(input: {
  operationId: string;
  staffId: string;
  payload: ManufacturingPayloadInput;
}): Promise<{ operationId: string; status: ManufacturingOperationStatus }> {
  const operationId = input.operationId.trim();
  const requestScope = await getOperationalStoreForRequest();
  const row = await prisma.manufacturingOperation.findUnique({
    where: { id: operationId },
    select: { status: true, staffId: true, storeId: true },
  });
  if (!row) {
    throw new ProductionBatchStateError('Production batch was not found.', 'BATCH_NOT_FOUND', 404);
  }
  assertProductionBatchInStore(row.storeId, requestScope);
  if (row.status === ManufacturingOperationStatus.posted || row.status === ManufacturingOperationStatus.void) {
    throw new ProductionBatchStateError('This batch can no longer be confirmed.', 'BATCH_LOCKED', 409);
  }
  const staffId = input.staffId.trim();
  if (row.staffId && row.staffId !== staffId) {
    throw new ProductionBatchStateError('Another staff member started this batch.', 'BATCH_OWNER', 409);
  }
  const payloadHash = manufacturingPayloadHash(input.payload);
  const confirmed = await prisma.manufacturingOperation.updateMany({
    where: {
      id: operationId,
      status: {
        in: [ManufacturingOperationStatus.draft, ManufacturingOperationStatus.confirmed],
      },
    },
    data: {
      status: ManufacturingOperationStatus.confirmed,
      payloadHash,
      response: {
        phase: 'confirmed',
        payload: input.payload,
      } as unknown as Prisma.InputJsonValue,
    },
  });
  if (confirmed.count === 0) {
    throw new ProductionBatchStateError('This batch can no longer be confirmed.', 'BATCH_LOCKED', 409);
  }
  return { operationId, status: ManufacturingOperationStatus.confirmed };
}

export async function voidProductionBatch(operationId: string, staffId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const requestScope = await getOperationalStoreForRequest();
    const locked = await tx.$queryRaw<
      Array<{
        status: ManufacturingOperationStatus;
        batch_reference_id: string;
        store_id: string | null;
      }>
    >`
      SELECT status, batch_reference_id, store_id
      FROM manufacturing_operations
      WHERE id = ${operationId}
      FOR UPDATE
    `;
    const row = locked[0];
    if (!row) {
      throw new ProductionBatchStateError('Production batch was not found.', 'BATCH_NOT_FOUND', 404);
    }
    assertProductionBatchInStore(row.store_id, requestScope);
    if (row.status === ManufacturingOperationStatus.void) {
      return;
    }
    const referenceId = row.batch_reference_id;
    if (
      row.status === ManufacturingOperationStatus.draft ||
      row.status === ManufacturingOperationStatus.confirmed
    ) {
      const postedLedger = await tx.inventoryTransaction.count({
        where: {
          referenceId,
          transactionType: { in: ['Production_Consume', 'Production_Output'] },
        },
      });
      if (postedLedger !== 0) {
        throw new ProductionBatchStateError(
          'Only posted batches can be voided.',
          'BATCH_NOT_POSTED',
          409
        );
      }
      const cancelled = await tx.manufacturingOperation.updateMany({
        where: { id: operationId, status: row.status },
        data: { status: ManufacturingOperationStatus.void, response: { phase: 'void' } },
      });
      if (cancelled.count !== 1) {
        throw new ProductionBatchStateError(
          'Only posted batches can be voided.',
          'BATCH_NOT_POSTED',
          409
        );
      }
      return;
    }
    if (row.status !== ManufacturingOperationStatus.posted) {
      throw new ProductionBatchStateError('Only posted batches can be voided.', 'BATCH_NOT_POSTED', 409);
    }
    const originals = await tx.inventoryTransaction.findMany({
      where: {
        referenceId,
        transactionType: { in: ['Production_Consume', 'Production_Output'] },
      },
      select: {
        productId: true,
        qtyChange: true,
        qtyCases: true,
        snapshotPackSize: true,
        snapshotPackUnit: true,
        snapshotYieldMultiplier: true,
        snapshotSplitFactor: true,
        snapshotSellablePerCase: true,
        transactionType: true,
        fromLocation: true,
        toLocation: true,
        unitCostAtTime: true,
        storeId: true,
      },
    });
    if (originals.length === 0) {
      throw new InventoryLedgerError('Batch ledger rows were not found.', 'MFG_VOID_FAILED', 409);
    }
    const fallbackStoreId = (await storeIdForWrite()) ?? undefined;
    for (const line of originals) {
      await tx.inventoryTransaction.create({
        data: {
          storeId: line.storeId ?? fallbackStoreId,
          productId: line.productId,
          staffId: staffId.trim(),
          qtyChange: -line.qtyChange,
          qtyCases:
            line.qtyCases != null
              ? new Prisma.Decimal(line.qtyCases).mul(-1)
              : null,
          snapshotPackSize: line.snapshotPackSize,
          snapshotPackUnit: line.snapshotPackUnit,
          snapshotYieldMultiplier: line.snapshotYieldMultiplier,
          snapshotSplitFactor: line.snapshotSplitFactor,
          snapshotSellablePerCase: line.snapshotSellablePerCase,
          transactionType: line.transactionType,
          fromLocation: line.toLocation,
          toLocation: line.fromLocation,
          unitCostAtTime: line.unitCostAtTime,
          referenceId: `${referenceId}-VOID`,
          notes: `Void reversal for ${referenceId}`,
        },
      });
    }
    const voided = await tx.manufacturingOperation.updateMany({
      where: {
        id: operationId,
        status: ManufacturingOperationStatus.posted,
      },
      data: { status: ManufacturingOperationStatus.void, response: { phase: 'void' } },
    });
    if (voided.count !== 1) {
      throw new ProductionBatchStateError('Only posted batches can be voided.', 'BATCH_NOT_POSTED', 409);
    }
  });
  invalidateInventoryCaches();
}