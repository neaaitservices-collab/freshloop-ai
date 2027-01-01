/**
 * FreshLoop previous case cost from vendor receipt history.
 * One batched ledger read for every product on the page.
 */
import { InventoryLocation, Prisma, TransactionType } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  pickPreviousCaseCost,
  receiptCaseCost,
} from '@/lib/domains/inventory/caseCostChange';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { catalogDisplayCaseCost } from '@/lib/domains/receiving/yieldPricing';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';

const RECEIPTS_PER_PRODUCT = 10;

export type PreviousCaseCostReceiptRow = {
  id: string;
  productId: string;
  timestamp: Date | string;
  unitCostAtTime: number | null;
  qtyChange: number | null;
  qtyCases: number | string | { toString(): string } | null;
};

function packForPricing(row: StockLevel): number {
  return row.receivePackSize > 0 ? row.receivePackSize : row.casePackSize > 0 ? row.casePackSize : 1;
}

function splitForPricing(row: StockLevel): number {
  return row.splitFactor > 0 ? row.splitFactor : 1;
}

/** Same current case cost the Inventory CASE COST cell formats. */
export function currentDisplayCaseCost(row: StockLevel): number | null {
  const cost = catalogDisplayCaseCost({
    receiveCaseCost: row.receiveCaseCost,
    standardCost: row.unitCost,
    packSize: packForPricing(row) * (row.yieldMultiplier ?? 1),
    splitFactor: splitForPricing(row),
  });
  return cost != null && cost > 0 ? cost : null;
}

function qtyCasesNumber(value: PreviousCaseCostReceiptRow['qtyCases']): number | null {
  if (value == null) return null;
  const parsed = typeof value === 'number' ? value : Number(value.toString());
  return Number.isFinite(parsed) ? parsed : null;
}

function receiptTime(value: Date | string): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

/** Group receipts newest first and pick the previous case cost for each product. */
export function previousCaseCostsFromReceiptRows(
  productIds: readonly string[],
  rows: readonly PreviousCaseCostReceiptRow[],
  currentCaseCostById: Map<string, number | null>
): Map<string, number | null> {
  const grouped = new Map<string, PreviousCaseCostReceiptRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.productId);
    if (list) list.push(row);
    else grouped.set(row.productId, [row]);
  }

  const result = new Map<string, number | null>();
  for (const productId of productIds) {
    const history = (grouped.get(productId) ?? [])
      .slice()
      .sort((a, b) => {
        const timeDiff = receiptTime(b.timestamp) - receiptTime(a.timestamp);
        if (timeDiff !== 0) return timeDiff;
        return b.id.localeCompare(a.id);
      })
      .slice(0, RECEIPTS_PER_PRODUCT)
      .map((row) =>
        receiptCaseCost({
          unitCostAtTime: row.unitCostAtTime,
          qtyChange: row.qtyChange,
          qtyCases: qtyCasesNumber(row.qtyCases),
        })
      );
    result.set(
      productId,
      pickPreviousCaseCost(currentCaseCostById.get(productId) ?? null, history)
    );
  }
  return result;
}

export async function loadPreviousCaseCosts(
  productIds: string[],
  currentCaseCostById: Map<string, number | null>,
  scope: OperationalStoreScope | undefined
): Promise<Map<string, number | null>> {
  if (productIds.length === 0) {
    return new Map();
  }
  const storeFilter = operationalStoreWhere(scope?.multiStore ? scope : undefined);
  const rows = await prisma.inventoryTransaction.findMany({
    where: {
      AND: [
        {
          productId: { in: productIds },
          transactionType: TransactionType.Receive,
          fromLocation: InventoryLocation.External_Vendor,
          qtyChange: { gt: 0 },
          unitCostAtTime: { gt: 0 },
          qtyCases: { gt: new Prisma.Decimal(0) },
          OR: [{ notes: null }, { NOT: { notes: { contains: 'Admin stock override' } } }],
        },
        ...(storeFilter ? [storeFilter] : []),
      ],
    },
    orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      productId: true,
      timestamp: true,
      unitCostAtTime: true,
      qtyChange: true,
      qtyCases: true,
    },
  });
  return previousCaseCostsFromReceiptRows(productIds, rows, currentCaseCostById);
}

export async function attachPreviousCaseCost(
  levels: StockLevel[],
  scope: OperationalStoreScope | undefined
): Promise<StockLevel[]> {
  if (levels.length === 0) return levels;
  const currentCaseCostById = new Map<string, number | null>();
  for (const level of levels) {
    currentCaseCostById.set(level.productId, currentDisplayCaseCost(level));
  }
  const previousById = await loadPreviousCaseCosts(
    levels.map((level) => level.productId),
    currentCaseCostById,
    scope
  );
  return levels.map((level) => ({
    ...level,
    previousCaseCost: previousById.get(level.productId) ?? null,
  }));
}
