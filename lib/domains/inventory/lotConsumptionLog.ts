import { randomUUID } from 'node:crypto';
import { movingAverageCostForStore } from '@/lib/domains/inventory/storeMovingAverageCost';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import type { LotTx } from '@/lib/domains/inventory/lots';

export type LotConsumptionAllocation = {
  lotId: string;
  qty: number;
  unitCost: number;
};

export function weightedAllocationUnitCost(
  allocations: ReadonlyArray<LotConsumptionAllocation>
): number {
  let qtySum = 0;
  let costSum = 0;
  for (const row of allocations) {
    if (!(row.qty > 0)) continue;
    qtySum += row.qty;
    costSum += row.qty * Math.max(0, row.unitCost);
  }
  if (!(qtySum > 0)) return 0;
  return Number((costSum / qtySum).toFixed(4));
}

export async function resolveConsumedUnitCostForStore(
  tx: LotTx,
  input: {
    productId: string;
    allocations: ReadonlyArray<LotConsumptionAllocation>;
    storeScope?: OperationalStoreScope;
    fallbackStandardCost?: number | null;
  }
): Promise<number> {
  const fromLots = weightedAllocationUnitCost(input.allocations);
  if (fromLots > 0) return fromLots;
  const mac = await movingAverageCostForStore(input.productId, input.storeScope, tx);
  if (mac > 0) return Number(mac.toFixed(4));
  if (input.fallbackStandardCost != null && input.fallbackStandardCost > 0) {
    return Number(input.fallbackStandardCost.toFixed(4));
  }
  return 0;
}

export async function recordLotConsumptions(
  tx: LotTx,
  input: {
    transactionId: string;
    productId: string;
    storeId?: string | null;
    allocations: ReadonlyArray<LotConsumptionAllocation>;
  }
): Promise<void> {
  const rows = input.allocations
    .filter((a) => a.qty > 0)
    .map((a) => ({
      id: randomUUID(),
      transactionId: input.transactionId,
      lotId: a.lotId,
      productId: input.productId,
      storeId: input.storeId ?? null,
      qty: Number(a.qty.toFixed(4)),
      unitCost: Number(Math.max(0, a.unitCost).toFixed(4)),
    }));
  if (rows.length === 0) return;
  await tx.inventoryLotConsumption.createMany({ data: rows });
}