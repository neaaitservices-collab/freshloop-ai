import { Prisma } from '@prisma/client';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsStoreSql } from '@/lib/domains/stores/statsStoreScope';
import { prisma } from '@/lib/db/prisma';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import { fromCents } from '@/lib/utils/money';
import { MIN_GROSS_SALES_FOR_WASTE_RATIO } from '@/lib/domains/stats/wasteKpi';

type SaleTotals = {
  margin_cents: number;
  cogs_cents: number;
  omitted: number;
};

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export type AdminSalesMargin = {
  marginPct: number | null;
  marginSales: number;
  omitted: number;
};

export async function loadAdminSalesMargin(range: StoreInstantRange, storeScope?: StatsStoreScope): Promise<AdminSalesMargin> {
  const rows = await prisma.$queryRaw<SaleTotals[]>(Prisma.sql`
    SELECT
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
      AND t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      ${statsStoreSql(storeScope, 't')}
  `);
  const marginRevenue = fromCents(num(rows[0]?.margin_cents));
  const cogs = fromCents(num(rows[0]?.cogs_cents));
  const omitted = num(rows[0]?.omitted);
  if (marginRevenue < MIN_GROSS_SALES_FOR_WASTE_RATIO) {
    return { marginPct: null, marginSales: marginRevenue, omitted };
  }
  const marginPct = Number((((marginRevenue - cogs) / marginRevenue) * 100).toFixed(2));
  return { marginPct, marginSales: marginRevenue, omitted };
}