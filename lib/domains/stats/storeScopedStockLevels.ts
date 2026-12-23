import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { buildStockLevel, type StockLevel } from '@/lib/domains/inventory/stock';
import { resolveParCases } from '@/lib/domains/inventory/parLevel';
import { DEFAULT_PAR_CASES } from '@/lib/domains/inventory/parLevel';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsStoreJoinOn } from '@/lib/domains/stores/statsStoreScope';

type ScopedRow = {
  productId: string;
  name: string;
  onHand: number;
  standardCost: number | null;
  receiveCaseCost: number | null;
  casePackSize: number | null;
  parCases: number | null;
  isManufactured: boolean;
  hasStockHistory: boolean;
  pullSensitivityDays: number | null;
};

/** Per-store on-hand (retail floor) and unit cost from scoped ledger rows only. */
export async function storeScopedStockLevels(
  scope: Extract<StatsStoreScope, { kind: 'store' }>
): Promise<StockLevel[]> {
  const joinOn = statsStoreJoinOn(scope, 't');
  const rows = await prisma.$queryRaw<ScopedRow[]>(Prisma.sql`
    SELECT
      p.id AS "productId",
      p.name,
      COALESCE(SUM(
        CASE
          WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "onHand",
      p."standardCost",
      p."receive_case_cost" AS "receiveCaseCost",
      p."casePackSize",
      p."parCases",
      p."isManufactured",
      (COUNT(t.id) > 0) AS "hasStockHistory",
      p."pull_sensitivity_days" AS "pullSensitivityDays"
    FROM products p
    LEFT JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id AND ${joinOn}
    WHERE p."catalogActive" = true AND p."isManufactured" = false
    GROUP BY p.id
  `);

  const setting = await findLatestStoreSetting();
  const defaultParCases = setting?.defaultParCases ?? DEFAULT_PAR_CASES;
  const pullDays =
    setting?.pullSensitivityDays === 2 ||
    setting?.pullSensitivityDays === 3 ||
    setting?.pullSensitivityDays === 4
      ? setting.pullSensitivityDays
      : 3;

  return rows.map((row) => {
    const casePack = row.casePackSize && row.casePackSize > 0 ? row.casePackSize : 1;
    const parCases = resolveParCases(row.parCases, defaultParCases);
    const onHand = Number(row.onHand) || 0;
    const unitCost =
      row.receiveCaseCost && row.receiveCaseCost > 0
        ? row.receiveCaseCost / casePack
        : row.standardCost && row.standardCost > 0
          ? row.standardCost
          : 0;
    const level = buildStockLevel({
      productId: row.productId,
      name: row.name,
      supplier: null,
      unitType: 'UNIT',
      casePackSize: casePack,
      unitCost,
      onHand,
      isManufactured: row.isManufactured,
      parCases,
      receiveCaseCost: row.receiveCaseCost,
      pullSensitivityDays: row.pullSensitivityDays,
      pullDays,
      daysRemaining: 999,
      shelfLifeMuted: true,
    });
    return {
      ...level,
      low: row.isManufactured ? false : level.low,
      hasStockHistory: Boolean(row.hasStockHistory),
    };
  });
}