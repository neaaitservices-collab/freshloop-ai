import { Prisma } from '@prisma/client';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsStoreSql } from '@/lib/domains/stores/statsStoreScope';
import { prisma } from '@/lib/db/prisma';
import { namesMapFromRefs, resolveDepartmentName } from '@/lib/domains/catalog/departmentLabels';
import { departmentBucket } from '@/lib/domains/executive/roiMath';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import { fromCents } from '@/lib/utils/money';

type SalesMarginGroup = {
  department: string;
  kitchen: number;
  sales_cents: number;
  margin_cents: number;
  cogs_cents: number;
};

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function foldSalesMarginByDepartment(
  groups: readonly SalesMarginGroup[],
  names?: ReadonlyMap<string, string>
): Array<{ id: string; label: string; sales: number; marginSales: number; cogs: number }> {
  const byBucket = new Map<string, { label: string; salesCents: number; marginCents: number; cogsCents: number }>();
  for (const group of groups) {
    const bucket = departmentBucket({
      fromLocation: num(group.kitchen) > 0 ? 'Kitchen_Prep' : 'Retail_Floor',
      referenceId: null,
      notes: null,
      department: group.department ?? '',
    });
    const liveLabel = resolveDepartmentName(group.department, names);
    const label = bucket.id === 'kitchen' ? bucket.label : liveLabel || bucket.label;
    const current = byBucket.get(bucket.id) ?? {
      label,
      salesCents: 0,
      marginCents: 0,
      cogsCents: 0,
    };
    current.salesCents += num(group.sales_cents);
    current.marginCents += num(group.margin_cents);
    current.cogsCents += num(group.cogs_cents);
    byBucket.set(bucket.id, current);
  }
  return [...byBucket.entries()].map(([id, entry]) => ({
    id,
    label: entry.label,
    sales: fromCents(entry.salesCents),
    marginSales: fromCents(entry.marginCents),
    cogs: fromCents(entry.cogsCents),
  }));
}

export async function loadAdminSalesMarginByDepartment(
  range: StoreInstantRange,
  storeScope?: StatsStoreScope
): Promise<Array<{ id: string; label: string; sales: number; marginSales: number; cogs: number }>> {
  const groups = await prisma.$queryRaw<SalesMarginGroup[]>(Prisma.sql`
    SELECT
      COALESCE(ref.code, p.department::text) AS department,
      CASE WHEN t."From_Location"::text = 'Kitchen_Prep' THEN 1 ELSE 0 END AS kitchen,
      COALESCE(SUM(
        CASE
          WHEN t."Qty_Change" < 0
            AND t.realized_line_revenue IS NOT NULL
            AND t.realized_line_revenue >= 0
          THEN ROUND((t.realized_line_revenue * 100)::numeric)
          ELSE 0
        END
      ), 0)::float8 AS sales_cents,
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
      ), 0)::float8 AS cogs_cents
    FROM "Inventory_Transactions" t
    JOIN products p ON p.id = t."Product_ID"
    LEFT JOIN department_refs ref ON ref.id = p.department_id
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
    GROUP BY COALESCE(ref.code, p.department::text), 2
  `);
  const refs = await prisma.departmentRef.findMany({ select: { code: true, name: true } });
  return foldSalesMarginByDepartment(groups, namesMapFromRefs(refs));
}