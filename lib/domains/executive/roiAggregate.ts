import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { volumetricScrapSqlPredicate } from '@/lib/domains/inventory/volumetricScrapLedger';
import {
  departmentBucket,
  type PeriodSalesFigure,
  type PeriodWasteFigure,
} from '@/lib/domains/executive/roiMath';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import {
  scrapTotalsForBucketCount,
  type ScrapBucketInputs,
} from '@/lib/domains/stats/scrapBucketEconomics';
import { fromCents, toCents } from '@/lib/utils/money';

type WasteGroup = {
  period: string;
  day: string;
  department: string;
  kitchen: number;
  discard_cents: number;
  omitted: number;
  scrap_cents: number;
  fallback_buckets: number;
};

type SaleGroup = {
  period: string;
  gross_cents: number;
  margin_cents: number;
  cogs_cents: number;
  omitted: number;
};

type ActivityGroup = {
  period: string;
  rows: number;
};

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Waste, sales, and row counts for both periods in three grouped queries.
 * Discards use Unit_Cost_At_Time. Margin uses the FIFO lot already received
 * at the sale, including a lot whose quantity is now zero. Lots are not
 * loaded into memory.
 */
export async function loadRoiAggregates(
  prior: StoreInstantRange,
  current: StoreInstantRange,
  pricing: ScrapBucketInputs
): Promise<{
  currentActivity: boolean;
  priorActivity: boolean;
  currentWaste: PeriodWasteFigure;
  priorWaste: PeriodWasteFigure;
  currentSales: PeriodSalesFigure;
  priorSales: PeriodSalesFigure;
}> {
  const priorStart = prior.startUtc;
  const currentStart = current.startUtc;
  const currentEnd = current.endUtc;
  const [wasteGroups, saleGroups, activityGroups] = await Promise.all([
    prisma.$queryRaw<WasteGroup[]>(Prisma.sql`
      SELECT
        CASE WHEN t."timestamp" >= ${currentStart} THEN 'current' ELSE 'prior' END AS period,
        to_char(t."timestamp" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Toronto', 'YYYY-MM-DD') AS day,
        p.department::text AS department,
        CASE
          WHEN ${volumetricScrapSqlPredicate('t')} OR t."From_Location"::text = 'Kitchen_Prep' THEN 1
          ELSE 0
        END AS kitchen,
        COALESCE(SUM(
          CASE
            WHEN ${volumetricScrapSqlPredicate('t')} THEN 0
            WHEN t."Unit_Cost_At_Time" >= 0 THEN
              ROUND(ROUND((t."Unit_Cost_At_Time" * 100)::numeric) * ABS(t."Qty_Change"))
            ELSE 0
          END
        ), 0)::float8 AS discard_cents,
        COALESCE(SUM(
          CASE
            WHEN NOT (${volumetricScrapSqlPredicate('t')}) AND t."Unit_Cost_At_Time" < 0 THEN 1
            ELSE 0
          END
        ), 0)::float8 AS omitted,
        COALESCE(SUM(
          CASE
            WHEN ${volumetricScrapSqlPredicate('t')}
              AND est.dollars IS NOT NULL
              AND est.dollars >= 0
            THEN ROUND((est.dollars * 100)::numeric)
            ELSE 0
          END
        ), 0)::float8 AS scrap_cents,
        COALESCE(SUM(
          CASE
            WHEN ${volumetricScrapSqlPredicate('t')}
              AND (est.dollars IS NULL OR est.dollars < 0)
            THEN buckets.n
            ELSE 0
          END
        ), 0)::float8 AS fallback_buckets
      FROM "Inventory_Transactions" t
      JOIN products p ON p.id = t."Product_ID"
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
        AND t."timestamp" >= ${priorStart}
        AND t."timestamp" < ${currentEnd}
      GROUP BY 1, 2, 3, 4
    `),
    prisma.$queryRaw<SaleGroup[]>`
      SELECT
        CASE WHEN t."timestamp" >= ${currentStart} THEN 'current' ELSE 'prior' END AS period,
        COALESCE(SUM(
          CASE
            WHEN t."Qty_Change" < 0
              AND t.realized_line_revenue IS NOT NULL
              AND t.realized_line_revenue >= 0
            THEN ROUND((t.realized_line_revenue * 100)::numeric)
            ELSE 0
          END
        ), 0)::float8 AS gross_cents,
        COALESCE(SUM(
          CASE
            WHEN t."Qty_Change" < 0
              AND t.realized_line_revenue IS NOT NULL
              AND t.realized_line_revenue >= 0
              AND lot.unit_cost IS NOT NULL
            THEN ROUND((t.realized_line_revenue * 100)::numeric)
            ELSE 0
          END
        ), 0)::float8 AS margin_cents,
        COALESCE(SUM(
          CASE
            WHEN t."Qty_Change" < 0
              AND t.realized_line_revenue IS NOT NULL
              AND t.realized_line_revenue >= 0
              AND lot.unit_cost IS NOT NULL
            THEN ROUND(ROUND((lot.unit_cost * 100)::numeric) * ABS(t."Qty_Change"))
            ELSE 0
          END
        ), 0)::float8 AS cogs_cents,
        COALESCE(SUM(
          CASE
            WHEN t."Qty_Change" < 0
              AND t.realized_line_revenue IS NOT NULL
              AND t.realized_line_revenue >= 0
              AND lot.unit_cost IS NULL
            THEN 1
            ELSE 0
          END
        ), 0)::float8 AS omitted
      FROM "Inventory_Transactions" t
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
        AND t."timestamp" >= ${priorStart}
        AND t."timestamp" < ${currentEnd}
      GROUP BY 1
    `,
    prisma.$queryRaw<ActivityGroup[]>`
      SELECT
        CASE WHEN "timestamp" >= ${currentStart} THEN 'current' ELSE 'prior' END AS period,
        COUNT(*)::float8 AS rows
      FROM "Inventory_Transactions"
      WHERE "Transaction_Type" IN ('Waste', 'Sale', 'POS_Sale')
        AND "timestamp" >= ${priorStart}
        AND "timestamp" < ${currentEnd}
      GROUP BY 1
    `,
  ]);

  const active = (period: 'current' | 'prior') =>
    activityGroups.some((group) => group.period === period && num(group.rows) > 0);

  return {
    currentActivity: active('current'),
    priorActivity: active('prior'),
    currentWaste: foldWaste(wasteGroups, 'current', active('current'), pricing),
    priorWaste: foldWaste(wasteGroups, 'prior', active('prior'), pricing),
    currentSales: foldSales(saleGroups, 'current'),
    priorSales: foldSales(saleGroups, 'prior'),
  };
}

export function foldWaste(
  groups: WasteGroup[],
  period: 'current' | 'prior',
  hasActivity: boolean,
  pricing: ScrapBucketInputs
): PeriodWasteFigure {
  if (!hasActivity) return { ok: false, reason: 'No ledger activity in this period.', omitted: 0 };
  const byDay = new Map<string, number>();
  const byDept = new Map<string, { label: string; cents: number }>();
  let cents = 0;
  let omitted = 0;
  for (const group of groups) {
    if (group.period !== period) continue;
    omitted += num(group.omitted);
    const bucketDollars = scrapTotalsForBucketCount(num(group.fallback_buckets), pricing).totalDollars;
    const groupCents = num(group.discard_cents) + num(group.scrap_cents) + toCents(bucketDollars);
    cents += groupCents;
    byDay.set(group.day, (byDay.get(group.day) ?? 0) + groupCents);
    const bucket =
      num(group.kitchen) > 0
        ? { id: 'kitchen', label: 'Kitchen' }
        : departmentBucket({
            fromLocation: 'Retail_Floor',
            referenceId: null,
            notes: null,
            department: group.department ?? '',
          });
    const current = byDept.get(bucket.id) ?? { label: bucket.label, cents: 0 };
    current.cents += groupCents;
    byDept.set(bucket.id, current);
  }
  return { ok: true, amount: fromCents(cents), omitted, byDay, byDept };
}

export function foldSales(groups: SaleGroup[], period: 'current' | 'prior'): PeriodSalesFigure {
  const group = groups.find((row) => row.period === period);
  if (!group) return { gross: 0, marginRevenue: 0, cogs: 0, omitted: 0 };
  return {
    gross: fromCents(num(group.gross_cents)),
    marginRevenue: fromCents(num(group.margin_cents)),
    cogs: fromCents(num(group.cogs_cents)),
    omitted: num(group.omitted),
  };
}
