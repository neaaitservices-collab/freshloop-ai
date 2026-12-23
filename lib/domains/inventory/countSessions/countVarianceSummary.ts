import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import {
  statsCountSessionSql,
  statsStoreSql,
  type StatsStoreScope,
} from '@/lib/domains/stores/statsStoreScope';

export function netCountVariance(lossDollars: number, gainDollars: number): number {
  return Number((gainDollars - lossDollars).toFixed(2));
}

export async function loadCountLossForLatestApprovedSession(
  input: {
    sessionId: string;
    approvedAt: Date;
  },
  storeScope?: StatsStoreScope
): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ loss: number }>>(Prisma.sql`
    SELECT COALESCE(SUM(ABS(t."Qty_Change") * t."Unit_Cost_At_Time"), 0)::float8 AS loss
    FROM "Inventory_Transactions" t
    WHERE t."Transaction_Type" = 'COUNT_LOSS'::"TransactionType"
      AND t."Qty_Change" < 0
      AND (
        (t."timestamp" >= ${input.approvedAt} ${statsStoreSql(storeScope, 't')})
        OR t."Reference_ID" IN (
          SELECT 'COUNT-LINE-' || cl.id
          FROM count_lines cl
          WHERE cl.session_id = ${input.sessionId}
        )
      )
  `);
  return Number((rows[0]?.loss ?? 0).toFixed(2));
}

export async function loadApprovedCountVarianceForRange(
  range: StoreInstantRange,
  storeScope?: StatsStoreScope
): Promise<{ lossDollars: number; gainDollars: number; sessionCount: number }> {
  const rows = await prisma.$queryRaw<
    Array<{ loss: number; gain: number; sessions: number }>
  >(Prisma.sql`
    SELECT
      COALESCE(
        SUM(ABS(t."Qty_Change") * t."Unit_Cost_At_Time")
          FILTER (WHERE t."Transaction_Type" = 'COUNT_LOSS'::"TransactionType" AND t."Qty_Change" < 0),
        0
      )::float8 AS loss,
      COALESCE(
        SUM(t."Qty_Change" * t."Unit_Cost_At_Time")
          FILTER (WHERE t."Transaction_Type" = 'COUNT_GAIN'::"TransactionType" AND t."Qty_Change" > 0),
        0
      )::float8 AS gain,
      COUNT(DISTINCT cs.id)::int AS sessions
    FROM count_sessions cs
    JOIN count_lines cl ON cl.session_id = cs.id
    JOIN "Inventory_Transactions" t ON t."Reference_ID" = ('COUNT-LINE-' || cl.id)
    WHERE cs.status = 'APPROVED'::"CountSessionStatus"
      AND cs.approved_at >= ${range.startUtc}
      AND cs.approved_at < ${range.endUtc}
      ${statsCountSessionSql(storeScope, 'cs')}
      ${statsStoreSql(storeScope, 't')}
  `);
  const row = rows[0];
  return {
    lossDollars: Number((row?.loss ?? 0).toFixed(2)),
    gainDollars: Number((row?.gain ?? 0).toFixed(2)),
    sessionCount: row?.sessions ?? 0,
  };
}