import type { StockLevel } from '@/lib/domains/inventory/stock';
import { formatUnits } from '@/lib/domains/receiving/yieldPricing';

export type CatalogStockTotals = {
  total: number;
  floor: number;
  rescue: number;
  production: number;
  storage: number;
};

/** Total on-hand across internal buckets; floor remains shopper-facing Retail_Floor units. */
export function catalogStockTotals(level: StockLevel): CatalogStockTotals {
  const floor = Number(level.onHand) || 0;
  const rescue = Number(level.kitchenPrepQty) || 0;
  const production = Number(level.productionQty ?? 0) || 0;
  const storage = Number(level.storageQty ?? 0) || 0;
  const total = Number((floor + rescue + production + storage).toFixed(4));
  return { total, floor, rescue, production, storage };
}

export function formatCatalogStockBreakdown(totals: CatalogStockTotals): string {
  const parts = [
    `Floor ${formatUnits(totals.floor)}`,
    `Rescue ${formatUnits(totals.rescue)}`,
    `Prod ${formatUnits(totals.production)}`,
  ];
  if (totals.storage > 0) {
    parts.push(`Storage ${formatUnits(totals.storage)}`);
  }
  return parts.join(' · ');
}