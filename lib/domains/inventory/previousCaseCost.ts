/**
 * FreshLoop previous case cost from vendor receipt history.
 * One SQL read returns the newest qualifying receipts for every product on the page.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/domains/inventory/ledger';
import {
  pickPreviousCaseCost,
  receiptCaseCost,
} from '@/lib/domains/inventory/caseCostChange';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { catalogDisplayCaseCost } from '@/lib/domains/receiving/yieldPricing';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreSql } from '@/lib/domains/stores/operationalStorePredicate';

const RECEIPTS_PER_PRODUCT = 10;

export type PreviousCaseCostReceiptRow = {
  id: string;
  productId: string;
  timestamp: Date | string;
  unitCostAtTime: number | null;
  qtyChange: number | null;
  qtyCases: number | string | { toString(): string } | null;
  snapshotPackUnit?: string | null;
  originalUnitAbbrev?: string | null;
  packMeasureUnit?: string | null;
  unitType?: string | null;
  receivePackSize?: number | null;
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
          snapshotPackUnit: row.snapshotPackUnit,
          originalUnitAbbrev: row.originalUnitAbbrev,
          packMeasureUnit: row.packMeasureUnit,
          unitType: row.unitType,
          receivePackSize: row.receivePackSize,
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
  const storeSql = operationalStoreSql(scope?.multiStore ? scope : undefined, 't');
  const rows = await prisma.$queryRaw<PreviousCaseCostReceiptRow[]>`
    SELECT
      ranked.id,
      ranked."productId",
      ranked.timestamp,
      ranked."unitCostAtTime",
      ranked."qtyChange",
      ranked."qtyCases",
      ranked."snapshotPackUnit",
      ranked."originalUnitAbbrev",
      ranked."packMeasureUnit",
      ranked."unitType",
      ranked."receivePackSize"
    FROM (
      SELECT
        t.id,
        t."Product_ID" AS "productId",
        t.timestamp,
        t."Unit_Cost_At_Time"::float8 AS "unitCostAtTime",
        t."Qty_Change"::float8 AS "qtyChange",
        t.qty_cases::float8 AS "qtyCases",
        t.snapshot_pack_unit AS "snapshotPackUnit",
        d.original_unit_abbrev AS "originalUnitAbbrev",
        p.pack_measure_unit AS "packMeasureUnit",
        p."unitType"::text AS "unitType",
        p."receivePackSize"::float8 AS "receivePackSize",
        ROW_NUMBER() OVER (
          PARTITION BY t."Product_ID"
          ORDER BY t.timestamp DESC, t.id DESC
        ) AS rn
      FROM "Inventory_Transactions" t
      INNER JOIN products p ON p.id = t."Product_ID"
      LEFT JOIN receiving_deliveries d ON d.transaction_id = t.id
      WHERE t."Product_ID" IN (${Prisma.join(productIds)})
        AND t."Transaction_Type" = 'Receive'::"TransactionType"
        AND t."From_Location" = 'External_Vendor'::"InventoryLocation"
        AND t.qty_cases > 0
        AND t."Qty_Change" > 0
        AND t."Unit_Cost_At_Time" > 0
        AND (t.notes IS NULL OR t.notes NOT LIKE '%Admin stock override%')
        ${storeSql}
    ) ranked
    WHERE ranked.rn <= ${RECEIPTS_PER_PRODUCT}
  `;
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
