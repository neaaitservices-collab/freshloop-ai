import { InventoryLocation, TransactionType, UnitType, type Department, type Prisma } from '@prisma/client';
import { recordLotConsumptions } from '@/lib/domains/inventory/lotConsumptionLog';
import {
  ledgerQtyCasesFields,
  normalizeProductPackFields,
  signedCaseDeltaFromSellableQty,
  getStockLevel,
  type StockLevel,
} from '@/lib/domains/inventory/stock';
import { resolveConsumedUnitCostForStore } from '@/lib/domains/inventory/lotConsumptionLog';
import { transferLotsFifoForStore } from '@/lib/domains/stores/operationalWriteStoreScope';
import { storeIdForWrite } from '@/lib/domains/stores/storeStamp';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { invalidateInventoryCaches } from '@/lib/domains/inventory/inventoryCache';

export async function confirmProductionDepartmentTransferLedger(
  tx: Prisma.TransactionClient,
  input: {
    transferId: string;
    productId: string;
    staffId: string;
    quantityReceived: number;
    destinationDepartment: Department;
    storeId: string;
    storeScope?: OperationalStoreScope;
    referenceId: string;
  }
): Promise<void> {
  const product = await tx.product.findUnique({ where: { id: input.productId } });
  if (!product) throw new Error('Item was not found.');
  const cost = product.standardCost && product.standardCost > 0 ? product.standardCost : 0;
  const packFields = normalizeProductPackFields({
    receivePackSize: product.receivePackSize,
    splitFactor: product.splitFactor,
    casePackSize: product.casePackSize,
  });
  const packUnit = product.unitType === UnitType.LBS ? 'lbs' : 'units';
  const qty = input.quantityReceived;
  const moveAllocations = await transferLotsFifoForStore(
    tx,
    {
      productId: input.productId,
      fromLocation: InventoryLocation.Deli_Grab_N_Go,
      toLocation: InventoryLocation.Retail_Floor,
      qty,
      receiveReferenceId: input.referenceId,
      unitCost: cost,
      excludeExpired: false,
      destinationDepartment: input.destinationDepartment,
    },
    input.storeScope
  );
  const moveUnitCost = await resolveConsumedUnitCostForStore(tx, {
    productId: input.productId,
    allocations: moveAllocations,
    storeScope: input.storeScope,
    fallbackStandardCost: cost,
  });
  const outCase = signedCaseDeltaFromSellableQty(-qty, packFields, packUnit);
  const inCase = signedCaseDeltaFromSellableQty(qty, packFields, packUnit);
  const moveStoreId =
    input.storeId !== undefined ? input.storeId : ((await storeIdForWrite()) ?? undefined);
  const deptLabel = input.destinationDepartment.replace(/_/g, ' ');
  const floorOutRow = await tx.inventoryTransaction.create({
    data: {
      storeId: moveStoreId,
      productId: input.productId,
      staffId: input.staffId,
      qtyChange: -qty,
      ...ledgerQtyCasesFields(outCase.qtyCases, outCase.snapshot),
      transactionType: TransactionType.Adjustment,
      fromLocation: InventoryLocation.Deli_Grab_N_Go,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: moveUnitCost,
      referenceId: input.referenceId,
      notes: `Production send to ${deptLabel} (transfer ${input.transferId})`,
    },
  });
  if (moveAllocations.length > 0) {
    await recordLotConsumptions(tx, {
      transactionId: floorOutRow.id,
      productId: input.productId,
      storeId: moveStoreId ?? null,
      allocations: moveAllocations,
    });
  }
  await tx.inventoryTransaction.create({
    data: {
      storeId: moveStoreId,
      productId: input.productId,
      staffId: input.staffId,
      qtyChange: qty,
      ...ledgerQtyCasesFields(inCase.qtyCases, inCase.snapshot),
      transactionType: TransactionType.Adjustment,
      fromLocation: InventoryLocation.Deli_Grab_N_Go,
      toLocation: InventoryLocation.Retail_Floor,
      unitCostAtTime: cost,
      referenceId: input.referenceId,
      notes: `Received on retail floor for ${deptLabel} (PDT-${input.transferId})`,
    },
  });
}

export async function reloadLevelAfterPdtConfirm(productId: string): Promise<StockLevel> {
  invalidateInventoryCaches();
  return getStockLevel(productId);
}