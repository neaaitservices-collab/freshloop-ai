import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { getStockLevels } from '@/lib/domains/inventory/stock';
import { volumetricScrapSqlPredicate } from '@/lib/domains/inventory/volumetricScrapLedger';
import {
  buildCogsByItemBreakdown,
  buildCountVarianceByItemBreakdown,
  buildInventoryByItemBreakdown,
  buildKnownWasteByItemBreakdown,
  type CogsByItemRawRow,
  type CountVarianceByItemRawRow,
  type InventoryByItemRawRow,
  type KnownWasteByItemRawRow,
  type StatsItemBreakdown,
} from '@/lib/domains/stats/statsItemBreakdowns';
import {
  scrapBucketInputsFromSettings,
  scrapTotalsForBucketCount,
  type ScrapBucketInputs,
} from '@/lib/domains/stats/scrapBucketEconomics';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsCountSessionSql, statsStoreSql } from '@/lib/domains/stores/statsStoreScope';
import { storeScopedStockLevels } from '@/lib/domains/stats/storeScopedStockLevels';

export async function loadCogsByItem(range: StoreInstantRange, storeScope?: StatsStoreScope): Promise<StatsItemBreakdown> {
  const rows = await prisma.$queryRaw<CogsByItemRawRow[]>(Prisma.sql`
    SELECT
      t."Product_ID" AS "productId",
      p.name AS "productName",
      p."unitType"::text AS "unitType",
      COALESCE(SUM(
        CASE
          WHEN t."Qty_Change" < 0
            AND t.realized_line_revenue IS NOT NULL
            AND t.realized_line_revenue >= 0
            AND lot.unit_cost IS NOT NULL
          THEN ABS(t."Qty_Change")
          ELSE 0
        END
      ), 0)::float8 AS qty,
      COALESCE(SUM(
        CASE
          WHEN t."Qty_Change" < 0
            AND t.realized_line_revenue IS NOT NULL
            AND t.realized_line_revenue >= 0
            AND lot.unit_cost IS NOT NULL
          THEN ROUND(ROUND((lot.unit_cost * 100)::numeric) * ABS(t."Qty_Change"))
          ELSE 0
        END
      ), 0)::float8 AS "cogsCents"
    FROM "Inventory_Transactions" t
    JOIN products p ON p.id = t."Product_ID"
    LEFT JOIN LATERAL (
      SELECT l.unit_cost_at_time AS unit_cost
      FROM inventory_lots l
      WHERE l.product_id = t."Product_ID"
        AND l.location = t."From_Location"
        AND l.received_at <= t."timestamp"
        AND l.unit_cost_at_time >= 0
      ORDER BY l.expiration_date ASC NULLS LAST, l.received_at ASC
      LIMIT 1
    ) lot ON true
    WHERE t."Transaction_Type" IN ('Sale', 'POS_Sale')
      AND t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      ${statsStoreSql(storeScope, 't')}
    GROUP BY t."Product_ID", p.name, p."unitType"
  `);
  return buildCogsByItemBreakdown(rows);
}

async function loadKnownWasteByItemRaw(range: StoreInstantRange, storeScope?: StatsStoreScope): Promise<KnownWasteByItemRawRow[]> {
  return prisma.$queryRaw<KnownWasteByItemRawRow[]>(Prisma.sql`
    SELECT
      t."Product_ID" AS "productId",
      p.name AS "productName",
      p."unitType"::text AS "unitType",
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')} THEN 0
          WHEN t."Unit_Cost_At_Time" >= 0 THEN ABS(t."Qty_Change")
          ELSE 0
        END
      ), 0)::float8 AS "discardQty",
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')} THEN 0
          WHEN t."Unit_Cost_At_Time" >= 0 THEN
            ROUND(ROUND((t."Unit_Cost_At_Time" * 100)::numeric) * ABS(t."Qty_Change"))
          ELSE 0
        END
      ), 0)::float8 AS "discardCents",
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')}
            AND est.dollars IS NOT NULL
            AND est.dollars >= 0
          THEN ROUND((est.dollars * 100)::numeric)
          ELSE 0
        END
      ), 0)::float8 AS "scrapCents",
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')}
            AND (est.dollars IS NULL OR est.dollars < 0)
          THEN buckets.n
          ELSE 0
        END
      ), 0)::float8 AS "fallbackBuckets",
      COALESCE(SUM(
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')} THEN buckets.n
          ELSE 0
        END
      ), 0)::float8 AS "scrapBucketCount"
    FROM "Inventory_Transactions" t
    LEFT JOIN products p ON p.id = t."Product_ID"
    LEFT JOIN LATERAL (
      SELECT
        CASE
          WHEN left(btrim(COALESCE(t.notes, '')), 1) = '{'
          THEN (regexp_match(t.notes, '"estimatedDollars"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)'))[1]::float8
          ELSE NULL
        END AS dollars
    ) est ON true
    LEFT JOIN LATERAL (
      SELECT
        CASE
          WHEN t."scrap_bucket_count" IS NOT NULL AND t."scrap_bucket_count" >= 0 THEN t."scrap_bucket_count"
          WHEN ABS(t."Qty_Change") > 0 THEN ABS(t."Qty_Change")
          WHEN left(btrim(COALESCE(t.notes, '')), 1) = '{'
          THEN COALESCE((regexp_match(t.notes, '"buckets"\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)'))[1]::float8, 0)
          ELSE COALESCE((regexp_match(COALESCE(t.notes, ''), '([0-9]+(?:\\.[0-9]+)?)'))[1]::float8, 0)
        END AS n
    ) buckets ON true
    WHERE t."Transaction_Type" = 'Waste'
      AND t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      ${statsStoreSql(storeScope, 't')}
    GROUP BY t."Product_ID", p.name, p."unitType"
  `);
}

function fallbackDollarsPerBucket(pricing: ScrapBucketInputs): number {
  const sample = scrapTotalsForBucketCount(1, pricing).totalDollars;
  return sample;
}

export async function loadKnownWasteByItem(
  range: StoreInstantRange,
  pricing: ScrapBucketInputs,
  storeScope?: StatsStoreScope
): Promise<StatsItemBreakdown> {
  const rows = await loadKnownWasteByItemRaw(range, storeScope);
  return buildKnownWasteByItemBreakdown(rows, fallbackDollarsPerBucket(pricing));
}

export async function loadCountVarianceByItem(range: StoreInstantRange, storeScope?: StatsStoreScope): Promise<StatsItemBreakdown> {
  const rows = await prisma.$queryRaw<CountVarianceByItemRawRow[]>(Prisma.sql`
    SELECT
      t."Product_ID" AS "productId",
      p.name AS "productName",
      p."unitType"::text AS "unitType",
      COALESCE(SUM(
        CASE
          WHEN t."Transaction_Type" = 'COUNT_LOSS'::"TransactionType" AND t."Qty_Change" < 0 THEN t."Qty_Change"
          WHEN t."Transaction_Type" = 'COUNT_GAIN'::"TransactionType" AND t."Qty_Change" > 0 THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS "varianceQty",
      COALESCE(SUM(
        CASE
          WHEN t."Transaction_Type" = 'COUNT_GAIN'::"TransactionType" AND t."Qty_Change" > 0
          THEN ROUND((t."Qty_Change" * t."Unit_Cost_At_Time" * 100)::numeric)
          WHEN t."Transaction_Type" = 'COUNT_LOSS'::"TransactionType" AND t."Qty_Change" < 0
          THEN -ROUND((ABS(t."Qty_Change") * t."Unit_Cost_At_Time" * 100)::numeric)
          ELSE 0
        END
      ), 0)::float8 AS "amountCents"
    FROM count_sessions cs
    JOIN count_lines cl ON cl.session_id = cs.id
    JOIN "Inventory_Transactions" t ON t."Reference_ID" = ('COUNT-LINE-' || cl.id)
    JOIN products p ON p.id = t."Product_ID"
    WHERE cs.status = 'APPROVED'::"CountSessionStatus"
      AND cs.approved_at >= ${range.startUtc}
      AND cs.approved_at < ${range.endUtc}
      ${statsCountSessionSql(storeScope, 'cs')}
      ${statsStoreSql(storeScope, 't')}
    GROUP BY t."Product_ID", p.name, p."unitType"
  `);
  return buildCountVarianceByItemBreakdown(rows);
}

export async function loadInventoryByItem(storeScope?: StatsStoreScope): Promise<StatsItemBreakdown> {
  const products = await prisma.product.findMany({
    where: { isManufactured: false, catalogActive: true },
    select: { id: true, name: true, unitType: true, standardCost: true },
  });
  const stockLevels =
    storeScope?.kind === 'store'
      ? await storeScopedStockLevels(storeScope)
      : await getStockLevels();
  const levelById = new Map(stockLevels.map((row) => [row.productId, row]));
  const rows: InventoryByItemRawRow[] = [];
  for (const product of products) {
    const level = levelById.get(product.id);
    const onHand = level?.onHand ?? 0;
    const unitCost =
      level?.unitCost && level.unitCost > 0
        ? level.unitCost
        : product.standardCost && product.standardCost > 0
          ? product.standardCost
          : 0;
    rows.push({
      productId: product.id,
      productName: product.name,
      unitType: product.unitType,
      onHand,
      unitCost,
    });
  }
  return buildInventoryByItemBreakdown(rows);
}

export async function loadKnownWasteByItemWithSettings(
  range: StoreInstantRange,
  storeScope?: StatsStoreScope
): Promise<StatsItemBreakdown> {
  const setting = await findLatestStoreSetting();
  const pricing = scrapBucketInputsFromSettings({
    scrapBucketVolumeL: setting?.scrapBucketVolumeL ?? 20,
    estimatedWeightPerLiterKg: setting?.estimatedWeightPerLiterKg ?? 0.65,
    defaultScrapCostPerKg: setting?.defaultScrapCostPerKg ?? 3.5,
  });
  return loadKnownWasteByItem(range, pricing, storeScope);
}
