import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { buildStockLevel, type StockLevel } from '@/lib/domains/inventory/stock';
import { DEFAULT_PAR_CASES, resolveParCases } from '@/lib/domains/inventory/parLevel';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { getDefaultStoreId } from '@/lib/domains/stores/activeStore';

type AllStoresRow = {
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

/** Per-(store, product) floored Retail_Floor stock, summed for all-stores rollup. */
export async function allStoresFlooredStockLevels(): Promise<StockLevel[]> {
  const defaultStoreId = (await getDefaultStoreId(prisma)) ?? '__default__';
  const rows = await prisma.$queryRaw<AllStoresRow[]>(Prisma.sql`
    WITH per_store AS (
      SELECT
        p.id AS "productId",
        p.name,
        COALESCE(t."store_id", ${defaultStoreId}) AS store_bucket,
        COALESCE(SUM(
          CASE
            WHEN t."To_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" > 0 THEN t."Qty_Change"
            WHEN t."From_Location" = 'Retail_Floor'::"InventoryLocation" AND t."Qty_Change" < 0 THEN t."Qty_Change"
            ELSE 0
          END
        ), 0)::float8 AS raw_on_hand,
        p."standardCost",
        p."receive_case_cost" AS "receiveCaseCost",
        p."casePackSize",
        p."parCases",
        p."isManufactured",
        p."pull_sensitivity_days" AS "pullSensitivityDays",
        (COUNT(t.id) > 0) AS "hasStockHistory"
      FROM products p
      LEFT JOIN "Inventory_Transactions" t ON t."Product_ID" = p.id
      WHERE p."catalogActive" = true AND p."isManufactured" = false
      GROUP BY p.id, store_bucket
    )
    SELECT
      "productId",
      name,
      COALESCE(SUM(GREATEST(raw_on_hand, 0)), 0)::float8 AS "onHand",
      "standardCost",
      "receiveCaseCost",
      "casePackSize",
      "parCases",
      "isManufactured",
      BOOL_OR("hasStockHistory") AS "hasStockHistory",
      "pullSensitivityDays"
    FROM per_store
    GROUP BY
      "productId",
      name,
      "standardCost",
      "receiveCaseCost",
      "casePackSize",
      "parCases",
      "isManufactured",
      "pullSensitivityDays"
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
    const unitCost = row.standardCost && row.standardCost > 0 ? row.standardCost : 0;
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