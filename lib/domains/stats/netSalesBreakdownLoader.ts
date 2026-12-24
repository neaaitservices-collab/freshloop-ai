import { Prisma } from '@prisma/client';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsStoreSql } from '@/lib/domains/stores/statsStoreScope';
import { namesMapFromRefs } from '@/lib/domains/catalog/departmentLabels';
import {
  buildNetSalesBreakdown,
  type NetSalesBreakdown,
  type NetSalesRawRow,
} from '@/lib/domains/stats/netSalesBreakdown';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import { prisma } from '@/lib/db/prisma';
import { signedSaleRevenueSql } from '@/lib/domains/stats/cogsLotSql';

export async function loadNetSalesBreakdown(range: StoreInstantRange, storeScope?: StatsStoreScope): Promise<NetSalesBreakdown> {
  const signed = signedSaleRevenueSql('t');
  const rows = await prisma.$queryRaw<NetSalesRawRow[]>(Prisma.sql`
    SELECT
      COALESCE(ref.code, p.department::text) AS department,
      CASE WHEN t."From_Location"::text = 'Kitchen_Prep' THEN 1 ELSE 0 END AS kitchen,
      t."Product_ID" AS "productId",
      p.name AS "productName",
      p."unitType"::text AS "unitType",
      COALESCE(SUM(ROUND((t.realized_line_revenue * 100)::numeric)), 0)::float8 AS "salesCents",
      COALESCE(SUM(-t."Qty_Change"), 0)::float8 AS units
    FROM "Inventory_Transactions" t
    LEFT JOIN products p ON p.id = t."Product_ID"
    LEFT JOIN department_refs ref ON ref.id = p.department_id
    WHERE t."Transaction_Type" IN ('Sale', 'POS_Sale')
      AND t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      ${statsStoreSql(storeScope, 't')}
      AND ${signed}
    GROUP BY COALESCE(ref.code, p.department::text), 2, t."Product_ID", p.name, p."unitType"
  `);
  const refs = await prisma.departmentRef.findMany({ select: { code: true, name: true } });
  return buildNetSalesBreakdown(rows, namesMapFromRefs(refs));
}