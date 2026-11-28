import type { InventoryItem, InventoryStatusType } from '@/types';
import { getStockLevels, type StockLevel } from '@/lib/domains/inventory/stock';
import { stockLevelToFusionItem } from '@/lib/domains/kitchen/prepToFusionItems';
import { prisma } from '@/lib/domains/inventory/ledger';
import type { Department } from '@prisma/client';

function departmentFromPrisma(value: Department): InventoryItem['department'] {
  const map: Record<Department, InventoryItem['department']> = {
    PRODUCE: 'PRODUCE',
    DAIRY: 'DAIRY',
    BAKERY: 'BAKERY',
    PANTRY: 'PANTRY',
    DELI_KITCHEN: 'PANTRY',
    GROCERY: 'GROCERY',
  };
  return map[value] ?? 'PRODUCE';
}

function statusForLevel(level: StockLevel, pullDays: number): InventoryStatusType {
  if (level.daysRemaining <= 0) return 'DISCARDED';
  if (level.daysRemaining <= pullDays) return 'PULL_RESCUE';
  if (level.isMarkdown) return 'MARKDOWN';
  if (level.daysRemaining <= pullDays + 1) return 'WARNING';
  return 'FRESH';
}

function levelToFloorItem(level: StockLevel, department: InventoryItem['department']): InventoryItem {
  const pullDays = level.pullDays;
  const base = stockLevelToFusionItem(level, department);
  return {
    ...base,
    quantity: level.onHand,
    location: 'Retail_Floor',
    status: statusForLevel(level, pullDays),
    pullThresholdDays: pullDays,
  };
}

/**
 * Retail floor rows for fusion.
 * Default: pull-window, next-day warning, and markdown SKUs.
 * Pass `productIds` to resolve an explicit selection, including SKUs outside that window.
 */
export async function getFloorPullFusionItems(
  _pullDays = 3,
  options?: { productIds?: string[] }
): Promise<InventoryItem[]> {
  const requested =
    options?.productIds && options.productIds.length > 0 ? new Set(options.productIds) : null;
  const levels = await getStockLevels().then((rows) =>
    rows.filter((row) => {
      if (!(row.onHand > 0)) return false;
      if (requested) return requested.has(row.productId);
      if (row.isMarkdown) return true;
      return row.daysRemaining <= row.pullDays + 1;
    })
  );
  if (levels.length === 0) return [];

  const products = await prisma.product.findMany({
    where: { id: { in: levels.map((p) => p.productId) } },
    select: { id: true, department: true },
  });
  const deptById = new Map(products.map((p) => [p.id, departmentFromPrisma(p.department)]));

  return levels.map((level) =>
    levelToFloorItem(level, deptById.get(level.productId) ?? 'PRODUCE')
  );
}
