import { TransactionType } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import {
  torontoRange,
  torontoToday,
  torontoYmd,
  type StoreInstantRange,
} from '@/lib/domains/stats/storeTime';
import { loadCountLossForLatestApprovedSession } from '@/lib/domains/inventory/countSessions/countVarianceSummary';
import { loadOpenVendorCreditsSummary } from '@/lib/domains/inventory/countSessions/openCreditsTotal';
import type { StatsStoreScope } from '@/lib/domains/stores/statsStoreScope';
import { statsCountSessionWhere } from '@/lib/domains/stores/statsStoreScope';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';
import { Prisma } from '@prisma/client';

export type LossReportRangeKey = 'today' | '7d' | '30d' | '90d' | 'mtd' | 'custom';

function addDaysYmd(ymd: string, days: number): string {
  const date = new Date(`${ymd}T12:00:00`);
  date.setDate(date.getDate() + days);
  return torontoYmd(date);
}

export function lossReportRange(key: LossReportRangeKey, custom?: StoreInstantRange | null): StoreInstantRange {
  const today = torontoToday();
  if (key === 'custom' && custom) return custom;
  if (key === 'today') return torontoRange(today, today);
  if (key === 'mtd') return torontoRange(`${today.slice(0, 8)}01`, today);
  const days = key === '7d' ? 7 : key === '30d' ? 30 : key === '90d' ? 90 : 30;
  const from = addDaysYmd(today, -days + 1);
  return torontoRange(from, today);
}

export async function loadUnexplainedLossReport(
  range: StoreInstantRange,
  operationalScope?: OperationalStoreScope
) {
  const storeFilter = operationalStoreWhere(operationalScope);
  const rows = await prisma.inventoryTransaction.findMany({
    where: {
      transactionType: TransactionType.COUNT_LOSS,
      qtyChange: { lt: 0 },
      timestamp: { gte: range.startUtc, lt: range.endUtc },
      ...(storeFilter ?? {}),
    },
    select: {
      qtyChange: true,
      unitCostAtTime: true,
      referenceId: true,
      product: { select: { id: true, name: true, department: true } },
    },
  });

  const lineIds = rows
    .map((row) => row.referenceId?.replace(/^COUNT-LINE-/, '') ?? '')
    .filter((id) => id.length > 0);
  const lineReasons =
    lineIds.length > 0
      ? await prisma.countLine.findMany({
          where: { id: { in: lineIds } },
          select: { id: true, reasonCode: true },
        })
      : [];
  const reasonByLine = new Map(lineReasons.map((row) => [row.id, row.reasonCode]));

  let totalLoss = 0;
  const byDepartment = new Map<string, number>();
  const byProduct = new Map<string, { name: string; dollars: number }>();
  const reasonCounts = new Map<string, number>();

  for (const row of rows) {
    const dollars = Math.abs(row.qtyChange) * row.unitCostAtTime;
    totalLoss += dollars;
    const dept = row.product.department;
    byDepartment.set(dept, (byDepartment.get(dept) ?? 0) + dollars);
    const product = byProduct.get(row.product.id) ?? { name: row.product.name, dollars: 0 };
    product.dollars += dollars;
    byProduct.set(row.product.id, product);
    const lineId = row.referenceId?.replace(/^COUNT-LINE-/, '') ?? '';
    const code = (lineId && reasonByLine.get(lineId)) || 'UNSPECIFIED';
    reasonCounts.set(code, (reasonCounts.get(code) ?? 0) + dollars);
  }

  const topProducts = [...byProduct.entries()]
    .map(([productId, value]) => ({ productId, ...value }))
    .sort((a, b) => b.dollars - a.dollars)
    .slice(0, 10);

  const openCredits = await loadOpenVendorCreditsSummary(
    operationalScope?.multiStore
      ? {
          kind: 'store',
          storeId: operationalScope.storeId,
          isDefaultStore: operationalScope.isDefaultStore,
        }
      : { kind: 'all' }
  );

  const sessionStoreSql =
    operationalScope?.multiStore === true
      ? Prisma.sql`AND cs.store_id = ${operationalScope.storeId}`
      : Prisma.empty;

  const lossRows = await prisma.$queryRaw<
    Array<{ session_id: string; approved_at: Date; loss_dollars: number }>
  >`
    SELECT cs.id AS session_id, cs.approved_at,
      COALESCE(SUM(ABS(t."Qty_Change") * t."Unit_Cost_At_Time"), 0)::float8 AS loss_dollars
    FROM count_sessions cs
    LEFT JOIN count_lines cl ON cl.session_id = cs.id
    LEFT JOIN "Inventory_Transactions" t ON t."Reference_ID" = ('COUNT-LINE-' || cl.id)
      AND t."Transaction_Type" = 'COUNT_LOSS'::"TransactionType"
      AND t."Qty_Change" < 0
    WHERE cs.status = 'APPROVED'
      AND cs.approved_at >= ${range.startUtc}
      AND cs.approved_at < ${range.endUtc}
      ${sessionStoreSql}
    GROUP BY cs.id, cs.approved_at
    ORDER BY cs.approved_at ASC
  `;

  return {
    totalLoss: Number(totalLoss.toFixed(2)),
    byDepartment: [...byDepartment.entries()].map(([department, dollars]) => ({
      department,
      dollars: Number(dollars.toFixed(2)),
    })),
    topProducts: topProducts.map((row) => ({ ...row, dollars: Number(row.dollars.toFixed(2)) })),
    reasonBreakdown: [...reasonCounts.entries()].map(([reasonCode, dollars]) => ({
      reasonCode,
      dollars: Number(dollars.toFixed(2)),
    })),
    countToCountTrend: lossRows.map((row) => ({
      sessionId: row.session_id,
      approvedAt: row.approved_at.toISOString(),
      lossDollars: Number(row.loss_dollars.toFixed(2)),
    })),
    pendingVendorCredits: openCredits,
    rangeLabel: `${range.from} – ${range.to}`,
  };
}

export async function unexplainedLossSinceLastApprovedCount(
  storeScope?: StatsStoreScope
): Promise<number> {
  const sessionWhere = statsCountSessionWhere(storeScope);
  const last = await prisma.countSession.findFirst({
    where: sessionWhere
      ? { AND: [{ status: 'APPROVED' }, sessionWhere] }
      : { status: 'APPROVED' },
    orderBy: { approvedAt: 'desc' },
    select: { id: true, approvedAt: true },
  });
  if (!last?.approvedAt) return 0;
  return loadCountLossForLatestApprovedSession(
    {
      sessionId: last.id,
      approvedAt: last.approvedAt,
    },
    storeScope
  );
}