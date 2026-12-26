import { Prisma, TransactionType } from '@prisma/client';
import { prisma, VOLUMETRIC_SCRAP_REF_PREFIX } from '@/lib/domains/inventory/ledger';
import {
  orderedDepartmentAlerts,
  resolveItemDepartment,
} from '@/lib/domains/catalog/departmentRef';
import { loadDepartmentRefState } from '@/lib/domains/catalog/departmentRefStore';
import type { WasteKpiReport } from '@/lib/domains/inventory/ledger';
import { getCachedRealTimeWastePctBounded } from '@/lib/domains/inventory/ledger';
import type { LedgerReadOptions } from '@/lib/domains/inventory/ledgerCache';
import { volumetricScrapSqlPredicate } from '@/lib/domains/inventory/volumetricScrapLedger';
import { belowParSkus, isBelowPar, outOfStockSkus } from '@/lib/domains/inventory/lowStock';
import { countsAsShortDatedAlert } from '@/lib/domains/orders/orderAlertLink';
import { allStoresFlooredStockLevels } from '@/lib/domains/stats/allStoresStockLevels';
import type { AdminPeriodFigures, DepartmentAlert, StoreStats } from '@/lib/domains/stats/storeStatsTypes';
import { findLatestStoreSetting } from '@/lib/domains/stats/storeSettingSelect';
import { signedSaleRevenueSql } from '@/lib/domains/stats/cogsLotSql';
import { logServerError } from '@/lib/domains/ai/apiError';
import { loadApprovedCountVarianceForRange } from '@/lib/domains/inventory/countSessions/countVarianceSummary';
import { unexplainedLossSinceLastApprovedCount } from '@/lib/domains/inventory/countSessions/lossReport';
import { rescueRatePct } from '@/lib/domains/stats/rescueCards';
import {
  scrapBucketInputsFromSettings,
  scrapTotalsForBucketCount,
} from '@/lib/domains/stats/scrapBucketEconomics';
import { halfOpenWasteBounds } from '@/lib/domains/stats/wasteKpi';
import {
  loadAdminWasteByDepartment,
  loadAdminWasteSplitByDepartment,
  loadProductionTransfersAtCost,
} from '@/lib/domains/stats/adminWasteByDepartment';
import { loadAdminSalesMargin } from '@/lib/domains/stats/adminSalesMargin';
import { loadAdminSalesMarginByDepartment } from '@/lib/domains/stats/adminSalesMarginByDepartment';
import { loadNetSalesBreakdown } from '@/lib/domains/stats/netSalesBreakdownLoader';
import {
  loadCogsByItem,
  loadCountVarianceByItem,
  loadInventoryByItem,
  loadKnownWasteByItemWithSettings,
} from '@/lib/domains/stats/statsItemBreakdownsLoader';
import { mergeDepartmentStatsRows } from '@/lib/domains/stats/adminStatsProfitability';
import {
  formatCardRangeLabel,
  formatRangeLabel,
  last30StoreDays,
  statsBoundsCacheKey,
  torontoRange,
} from '@/lib/domains/stats/storeTime';
import type { StoreInstantRange } from '@/lib/domains/stats/storeTime';
import { ledgerAmountWhenPresent } from '@/lib/domains/stats/wasteKpi';
import { fromCents } from '@/lib/utils/money';
import { storeScopedStockLevels } from '@/lib/domains/stats/storeScopedStockLevels';
import {
  mergeInventoryTransactionWhere,
  statsScopeCacheKey,
  statsStoreSql,
  type StatsStoreScope,
} from '@/lib/domains/stores/statsStoreScope';
import { supplierRecordStatsWhere } from '@/lib/domains/stores/supplierRecordStoreScope';

export type {
  AdminPeriodFigures,
  DepartmentAlert,
  RescueOutcomeDay,
  RescueSlice,
  RevenueDay,
  StoreStats,
} from '@/lib/domains/stats/storeStatsTypes';

function money(value: number): number {
  return Number(value.toFixed(2));
}

/** Overview metric: log failures and surface null so /admin can render "—". */
export async function loadSafeOverviewCount(
  scope: string,
  load: () => Promise<number>
): Promise<number | null> {
  try {
    return await load();
  } catch (error) {
    logServerError(scope, error);
    return null;
  }
}

interface RangeDayTotal {
  day: string;
  recovered: number;
  lost: number;
  rescueUnits: number;
  discardUnits: number;
}

interface RangeChartPage {
  totalCount: number;
  totals: RangeDayTotal[];
}

function scopedRangeCacheKey(range: StoreInstantRange, storeScope?: StatsStoreScope): string {
  return `${statsBoundsCacheKey(range)}|${statsScopeCacheKey(storeScope)}`;
}

/** Full-range sums by Toronto day. Day totals are SQL aggregates, not a capped row list. */
export async function loadRangeChart(
  range: StoreInstantRange,
  storeScope?: StatsStoreScope
): Promise<RangeChartPage> {
  const where = mergeInventoryTransactionWhere(
    {
      transactionType: { in: [TransactionType.Rescue, TransactionType.Waste] },
      timestamp: { gte: range.startUtc, lt: range.endUtc },
    },
    storeScope
  );
  const [totalCount, totals] = await Promise.all([
    prisma.inventoryTransaction.count({ where }),
    prisma.$queryRaw<
      Array<{
        day: string;
        recovered: number;
        lost: number;
        rescue_units: number;
        discard_units: number;
      }>
    >`
      SELECT
        to_char(t."timestamp" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Toronto', 'YYYY-MM-DD') AS day,
        COALESCE(SUM(
          CASE
            WHEN t."Transaction_Type" = 'Rescue'
              AND t."To_Location" = 'Kitchen_Prep'
              AND t."Qty_Change" > 0
            THEN t."Qty_Change" * (
              CASE
                WHEN p."retailPrice" IS NOT NULL AND p."retailPrice" > 0 THEN p."retailPrice"
                WHEN t."Unit_Cost_At_Time" > 0 THEN t."Unit_Cost_At_Time"
                ELSE 0
              END
            )
            ELSE 0
          END
        ), 0)::float8 AS recovered,
        COALESCE(SUM(
          CASE
            WHEN t."Transaction_Type" = 'Waste'
              AND (t."Reference_ID" IS NULL OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`})
              AND (
                t.notes IS NULL
                OR (
                  position('volumetric scrap' in lower(t.notes)) = 0
                  AND position('cubeta' in lower(t.notes)) = 0
                )
              )
            THEN abs(t."Qty_Change") * t."Unit_Cost_At_Time"
            ELSE 0
          END
        ), 0)::float8 AS lost,
        COALESCE(SUM(
          CASE
            WHEN t."Transaction_Type" = 'Rescue'
              AND t."To_Location" = 'Kitchen_Prep'
              AND t."Qty_Change" > 0
            THEN t."Qty_Change"
            ELSE 0
          END
        ), 0)::float8 AS rescue_units,
        COALESCE(SUM(
          CASE
            WHEN t."Transaction_Type" = 'Waste'
              AND (t."Reference_ID" IS NULL OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`})
              AND (
                t.notes IS NULL
                OR (
                  position('volumetric scrap' in lower(t.notes)) = 0
                  AND position('cubeta' in lower(t.notes)) = 0
                )
              )
            THEN abs(t."Qty_Change")
            ELSE 0
          END
        ), 0)::float8 AS discard_units
      FROM "Inventory_Transactions" t
      JOIN products p ON p.id = t."Product_ID"
      WHERE t."timestamp" >= ${range.startUtc}
        AND t."timestamp" < ${range.endUtc}
        AND t."Transaction_Type" IN ('Rescue', 'Waste')
        ${statsStoreSql(storeScope, 't')}
      GROUP BY 1
    `,
  ]);
  return {
    totalCount,
    totals: totals.map((row) => ({
      day: row.day,
      recovered: Number(row.recovered),
      lost: Number(row.lost),
      rescueUnits: Number(row.rescue_units),
      discardUnits: Number(row.discard_units),
    })),
  };
}

/** Same 60s window as the stock-level cache, so admin and orders do not age out apart. */
const CACHE_MS = 60_000;
const PERIOD_CACHE_MS = 15_000;
let cachedStats: { at: number; value: Promise<StoreStats> } | null = null;
const rangedStatsCache = new Map<string, { at: number; value: Promise<StoreStats> }>();
const periodCache = new Map<string, { at: number; value: Promise<AdminPeriodFigures> }>();

export function invalidateStoreStats(): void {
  cachedStats = null;
  rangedStatsCache.clear();
  periodCache.clear();
}

export function getStoreStats(
  transferRange?: StoreInstantRange | null,
  options?: LedgerReadOptions,
  storeScope?: StatsStoreScope
): Promise<StoreStats> {
  if (!transferRange) {
    const cacheKey = statsScopeCacheKey(storeScope);
    const now = Date.now();
    const hit =
      cacheKey === 'all' ? cachedStats : rangedStatsCache.get(`default|${cacheKey}`);
    if (!options?.bypassCache && hit && now - hit.at < CACHE_MS) {
      return hit.value;
    }
    const value = loadStoreStats(null, storeScope).catch((error: unknown) => {
      if (cacheKey === 'all') cachedStats = null;
      else rangedStatsCache.delete(`default|${cacheKey}`);
      throw error;
    });
    const entry = { at: now, value };
    if (cacheKey === 'all') cachedStats = entry;
    else rangedStatsCache.set(`default|${cacheKey}`, entry);
    return value;
  }
  const key = `${scopedRangeCacheKey(transferRange, storeScope)}`;
  const now = Date.now();
  const hit = rangedStatsCache.get(key);
  if (!options?.bypassCache && hit && now - hit.at < CACHE_MS) return hit.value;
  const value = loadStoreStats(transferRange, storeScope).catch((error: unknown) => {
    rangedStatsCache.delete(key);
    throw error;
  });
  rangedStatsCache.set(key, { at: now, value });
  return value;
}

/** Attach canonical ledger waste KPI fields (single source of truth). */
export function applyWasteKpiToStoreStats(stats: StoreStats, wasteKpi: WasteKpiReport): StoreStats {
  return {
    ...stats,
    wastePct: wasteKpi.wastePct,
    totalWasteValue: wasteKpi.totalWasteValue,
    grossSalesRevenue: wasteKpi.grossSalesRevenue,
    targetWastePct: wasteKpi.targetWastePct,
  };
}

/**
 * A passed range is half-open [startUtc, endUtc). No range keeps
 * kpiLookbackRange. Inventory value does not use this window.
 */
function wasteKpiOptions(transferRange?: StoreInstantRange | null) {
  if (!transferRange) return undefined;
  return halfOpenWasteBounds(transferRange);
}

function loadAdminWasteKpi(
  transferRange?: StoreInstantRange | null,
  options?: LedgerReadOptions,
  storeScope?: StatsStoreScope
) {
  const bounds = wasteKpiOptions(transferRange);
  if (bounds) return getCachedRealTimeWastePctBounded(bounds, options, storeScope);
  return getCachedRealTimeWastePctBounded(null, options, storeScope);
}


/** Admin dashboard: inventory/chart stats + live waste KPI in one round-trip. */
export async function getAdminStoreStatsBundle(
  transferRange?: StoreInstantRange | null,
  options?: LedgerReadOptions,
  storeScope?: StatsStoreScope
): Promise<{
  stats: StoreStats;
  wasteKpi: WasteKpiReport;
}> {
  const [baseStats, wasteKpi] = await Promise.all([
    getStoreStats(transferRange, options, storeScope),
    loadAdminWasteKpi(transferRange, options, storeScope),
  ]);
  return { stats: applyWasteKpiToStoreStats(baseStats, wasteKpi), wasteKpi };
}

/**
 * Scorecard period: rescued, lost, scraps, and sales.
 * Does not read on-hand inventory, alerts, or the transfer-chart series.
 * Rescue, scraps, and sales all use [startUtc, endUtc).
 */
export function getAdminPeriodFigures(
  range: StoreInstantRange,
  options?: LedgerReadOptions,
  storeScope?: StatsStoreScope
): Promise<AdminPeriodFigures> {
  const key = scopedRangeCacheKey(range, storeScope);
  const now = Date.now();
  const hit = periodCache.get(key);
  if (!options?.bypassCache && hit && now - hit.at < PERIOD_CACHE_MS) return hit.value;
  const value = loadAdminPeriodFigures(range, storeScope).catch((error: unknown) => {
    periodCache.delete(key);
    throw error;
  });
  periodCache.set(key, { at: now, value });
  return value;
}

async function loadPeriodRescueTotals(range: StoreInstantRange, storeScope?: StatsStoreScope) {
  const rows = await prisma.$queryRaw<
    Array<{
      recovered: number;
      lost: number;
      rescue_units: number;
      discard_units: number;
    }>
  >`
    SELECT
      COALESCE(SUM(
        CASE
          WHEN t."Transaction_Type" = 'Rescue'
            AND t."To_Location" = 'Kitchen_Prep'
            AND t."Qty_Change" > 0
          THEN t."Qty_Change" * (
            CASE
              WHEN p."retailPrice" IS NOT NULL AND p."retailPrice" > 0 THEN p."retailPrice"
              WHEN t."Unit_Cost_At_Time" > 0 THEN t."Unit_Cost_At_Time"
              ELSE 0
            END
          )
          ELSE 0
        END
      ), 0)::float8 AS recovered,
      COALESCE(SUM(
        CASE
          WHEN t."Transaction_Type" = 'Waste'
            AND (t."Reference_ID" IS NULL OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`})
            AND (
              t.notes IS NULL
              OR (
                position('volumetric scrap' in lower(t.notes)) = 0
                AND position('cubeta' in lower(t.notes)) = 0
              )
            )
          THEN abs(t."Qty_Change") * t."Unit_Cost_At_Time"
          ELSE 0
        END
      ), 0)::float8 AS lost,
      COALESCE(SUM(
        CASE
          WHEN t."Transaction_Type" = 'Rescue'
            AND t."To_Location" = 'Kitchen_Prep'
            AND t."Qty_Change" > 0
          THEN t."Qty_Change"
          ELSE 0
        END
      ), 0)::float8 AS rescue_units,
      COALESCE(SUM(
        CASE
          WHEN t."Transaction_Type" = 'Waste'
            AND (t."Reference_ID" IS NULL OR t."Reference_ID" NOT LIKE ${`${VOLUMETRIC_SCRAP_REF_PREFIX}%`})
            AND (
              t.notes IS NULL
              OR (
                position('volumetric scrap' in lower(t.notes)) = 0
                AND position('cubeta' in lower(t.notes)) = 0
              )
            )
          THEN abs(t."Qty_Change")
          ELSE 0
        END
      ), 0)::float8 AS discard_units
    FROM "Inventory_Transactions" t
    JOIN products p ON p.id = t."Product_ID"
    WHERE t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      AND t."Transaction_Type" IN ('Rescue', 'Waste')
      ${statsStoreSql(storeScope, 't')}
  `;
  const row = rows[0];
  const rescued = Number(row?.recovered ?? 0);
  const lost = Number(row?.lost ?? 0);
  return {
    rescued,
    lost,
    rescueUnits: Number(row?.rescue_units ?? 0),
    discardUnits: Number(row?.discard_units ?? 0),
    rate: rescueRatePct(rescued, lost),
  };
}

async function loadPeriodScrapTotals(
  range: StoreInstantRange,
  scrapInputs: ReturnType<typeof scrapBucketInputsFromSettings>,
  storeScope?: StatsStoreScope
): Promise<{ dollars: number; buckets: number }> {
  const rows = await prisma.$queryRaw<
    Array<{ scrapCents: number; fallbackBuckets: number; totalBuckets: number }>
  >(Prisma.sql`
    SELECT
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
      ), 0)::float8 AS "totalBuckets"
    FROM "Inventory_Transactions" t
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
  `);
  const row = rows[0];
  const fallbackBuckets = Number(row?.fallbackBuckets ?? 0);
  const dollars = Number(
    (
      fromCents(Number(row?.scrapCents ?? 0)) +
      scrapTotalsForBucketCount(fallbackBuckets, scrapInputs).totalDollars
    ).toFixed(2)
  );
  const totalBuckets = Number(row?.totalBuckets ?? 0);
  return { dollars, buckets: totalBuckets };
}

async function loadPeriodSales(
  range: StoreInstantRange,
  storeScope?: StatsStoreScope
): Promise<number | null> {
  const signed = signedSaleRevenueSql('t');
  const rows = await prisma.$queryRaw<Array<{ cents: number; priced: number }>>(Prisma.sql`
    SELECT
      COALESCE(SUM(
        CASE
          WHEN ${signed}
          THEN ROUND((t."realized_line_revenue" * 100)::numeric)
          ELSE 0
        END
      ), 0)::float8 AS cents,
      COUNT(*) FILTER (
        WHERE ${signed}
      )::int AS priced
    FROM "Inventory_Transactions" t
    WHERE t."timestamp" >= ${range.startUtc}
      AND t."timestamp" < ${range.endUtc}
      AND t."Transaction_Type" IN ('Sale', 'POS_Sale')
      ${statsStoreSql(storeScope, 't')}
  `);
  return ledgerAmountWhenPresent(fromCents(Number(rows[0]?.cents ?? 0)), Number(rows[0]?.priced ?? 0));
}

async function loadAdminPeriodFigures(
  range: StoreInstantRange,
  storeScope?: StatsStoreScope
): Promise<AdminPeriodFigures> {
  const setting = await findLatestStoreSetting(storeScope);
  const scrapInputs = scrapBucketInputsFromSettings({
    scrapBucketVolumeL: setting?.scrapBucketVolumeL ?? 20,
    estimatedWeightPerLiterKg: setting?.estimatedWeightPerLiterKg ?? 0.65,
    defaultScrapCostPerKg: setting?.defaultScrapCostPerKg ?? 3.5,
  });
  const [
    rescue,
    scrap,
    sales,
    productionTransfersAtCost,
    wasteByDepartment,
    margin,
    countVariance,
    salesByDepartment,
    wasteSplitByDepartment,
    netSalesBreakdown,
    cogsByItem,
    knownWasteByItem,
    countVarianceByItem,
    inventoryByItem,
  ] = await Promise.all([
    loadPeriodRescueTotals(range, storeScope),
    loadPeriodScrapTotals(range, scrapInputs, storeScope),
    loadPeriodSales(range, storeScope),
    loadProductionTransfersAtCost(range, storeScope),
    loadAdminWasteByDepartment(range, storeScope).then((rows) =>
      rows.map((row) => ({ id: row.id, label: row.label, dollars: row.amount }))
    ),
    loadAdminSalesMargin(range, storeScope),
    loadApprovedCountVarianceForRange(range, storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-count-variance', error);
      return null;
    }),
    loadAdminSalesMarginByDepartment(range, storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-dept-sales', error);
      return null;
    }),
    loadAdminWasteSplitByDepartment(range, storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-dept-waste-split', error);
      return null;
    }),
    loadNetSalesBreakdown(range, storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-net-sales-breakdown', error);
      return null;
    }),
    loadCogsByItem(range, storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-cogs-by-item', error);
      return null;
    }),
    loadKnownWasteByItemWithSettings(range, storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-known-waste-by-item', error);
      return null;
    }),
    loadCountVarianceByItem(range, storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-count-variance-by-item', error);
      return null;
    }),
    loadInventoryByItem(storeScope).catch((error: unknown) => {
      logServerError('store-stats.period-inventory-by-item', error);
      return null;
    }),
  ]);
  const statsByDepartment =
    salesByDepartment && wasteSplitByDepartment
      ? mergeDepartmentStatsRows(
          salesByDepartment,
          wasteSplitByDepartment.map((row) => ({
            id: row.id,
            label: row.label,
            discardDollars: row.discardDollars,
            scrapDollars: row.scrapDollars,
          }))
        )
      : null;
  return {
    rescuedValue: money(rescue.rescued),
    lostValue: money(rescue.lost),
    scrapDollars: scrap.dollars,
    scrapBuckets: scrap.buckets,
    sales,
    productionTransfersAtCost: money(productionTransfersAtCost),
    wasteByDepartment,
    marginPct: margin.marginPct,
    marginSales: margin.marginSales,
    countLossDollars: countVariance?.lossDollars ?? null,
    countGainDollars: countVariance?.gainDollars ?? null,
    statsByDepartment,
    netSalesBreakdown,
    cogsByItem,
    knownWasteByItem,
    countVarianceByItem,
    inventoryByItem,
  };
}

async function loadStatProducts(tableReady: boolean) {
  const where = { isManufactured: false, catalogActive: true } as const;
  const select = {
    id: true,
    department: true,
    standardCost: true,
    retailPrice: true,
    casePackSize: true,
    parCases: true,
  } as const;
  if (!tableReady) {
    const rows = await prisma.product.findMany({ where, select });
    return rows.map((row) => ({ ...row, departmentId: null as string | null }));
  }
  try {
    return await prisma.product.findMany({
      where,
      select: { ...select, departmentId: true },
    });
  } catch {
    const rows = await prisma.product.findMany({ where, select });
    return rows.map((row) => ({ ...row, departmentId: null as string | null }));
  }
}

async function loadStoreStats(
  transferRange?: StoreInstantRange | null,
  storeScope?: StatsStoreScope
): Promise<StoreStats> {
  const now = new Date();
  const rolling = last30StoreDays(now);
  const cardBounds = transferRange ?? torontoRange(rolling.from, rolling.to);
  const departmentState = await loadDepartmentRefState();
  const scopedStore = storeScope?.kind === 'store' ? storeScope : undefined;

  const [products, stockLevels, expirations, setting, pendingCredits, rescueTotals, unexplainedLossLastCount] =
    await Promise.all([
    loadStatProducts(departmentState.ready),
    scopedStore ? storeScopedStockLevels(scopedStore) : allStoresFlooredStockLevels(),
    prisma.$queryRaw<Array<{ productId: string; expirationDate: Date }>>(Prisma.sql`
      SELECT DISTINCT ON (t."Product_ID")
        t."Product_ID" AS "productId",
        t."expirationDate"
      FROM "Inventory_Transactions" t
      WHERE t."expirationDate" IS NOT NULL
        ${statsStoreSql(storeScope, 't')}
      ORDER BY t."Product_ID", t."timestamp" DESC
    `),
    findLatestStoreSetting(storeScope),
    loadSafeOverviewCount('store-stats.pending-approvals', () =>
      prisma.receivingDisposition.count({
        where: {
          reason: 'NOT_RECEIVED',
          status: 'PENDING_CREDIT',
          ...(supplierRecordStatsWhere(storeScope) ?? {}),
        },
      })
    ),
    loadPeriodRescueTotals(cardBounds, storeScope),
    loadSafeOverviewCount('store-stats.unexplained-loss-last-count', () =>
      unexplainedLossSinceLastApprovedCount(storeScope)
    ),
  ]);

  const levelById = new Map(stockLevels.map((row) => [row.productId, row]));
  const expirationById = new Map(expirations.map((row) => [row.productId, row.expirationDate]));

  let inventoryValue = 0;
  let expiringWithin48h = 0;
  let pulls = 0;
  const pullSensitivityDays =
    setting?.pullSensitivityDays === 2 ||
    setting?.pullSensitivityDays === 3 ||
    setting?.pullSensitivityDays === 4
      ? setting.pullSensitivityDays
      : 3;
  const refsById = new Map(departmentState.rows.map((row) => [row.id, row]));
  const resolvedById = new Map(
    products.map((product) => [
      product.id,
      resolveItemDepartment({
        departmentId: product.departmentId,
        enumCode: product.department,
        refsById,
        unavailable: !departmentState.ready,
      }),
    ])
  );
  const slots = orderedDepartmentAlerts({
    rows: departmentState.rows,
    unavailable: !departmentState.ready,
    items: products.map((product) => ({
      departmentId: product.departmentId,
      enumCode: product.department,
    })),
  });
  const alerts = new Map<string, DepartmentAlert>(
    slots.map((slot) => [slot.code, { department: slot.name, code: slot.code, low: 0, expiring: 0 }])
  );

  for (const product of products) {
    const level = levelById.get(product.id);
    const onHand = level?.onHand ?? 0;
    const unitCost =
      level?.unitCost && level.unitCost > 0
        ? level.unitCost
        : product.standardCost && product.standardCost > 0
          ? product.standardCost
          : 0;
    if (onHand > 0) inventoryValue += onHand * unitCost;

    if (onHand <= 0) continue;

    const resolved = resolvedById.get(product.id);
    const departmentCode = resolved?.code ?? product.department;
    let bucket = alerts.get(departmentCode);
    if (!bucket) {
      bucket = {
        department: resolved?.name ?? product.department,
        code: departmentCode,
        low: 0,
        expiring: 0,
      };
      alerts.set(departmentCode, bucket);
    }
    if (level && isBelowPar(level)) bucket.low += 1;

    const expiration = expirationById.get(product.id);
    if (level && level.onHand > 0 && level.daysRemaining <= level.pullDays) pulls += 1;
    if (countsAsShortDatedAlert({ onHand, expirationDate: expiration ?? null }, now)) {
      expiringWithin48h += 1;
      bucket.expiring += 1;
    }
  }

  const cardTotals = rescueTotals;
  const rescuedValue = cardTotals.rescued;
  const discardValue = cardTotals.lost;
  const wasteReductionPct = cardTotals.rate;

  return {
    rescuedValue: money(rescuedValue),
    lostValue: money(discardValue),
    expiringWithin48h,
    inventoryValue: money(inventoryValue),
    wasteReductionPct,
    wastePct: null,
    totalWasteValue: null,
    grossSalesRevenue: null,
    targetWastePct: setting?.targetWastePct ?? 2.5,
    pullSensitivityDays,
    pulls,
    lowCount: belowParSkus(stockLevels).length,
    outOfStockCount: outOfStockSkus(stockLevels).length,
    pendingApprovalsCount: pendingCredits,
    unexplainedLossLastCount,
    rescueVsDiscard: [
      { name: 'Production transfers', units: Number(cardTotals.rescueUnits.toFixed(2)) },
      { name: 'Discard', units: Number(cardTotals.discardUnits.toFixed(2)) },
    ],
    // Day buckets only fed the transfer chart. The scorecard and executive KPIs use totals.
    revenueDays: [],
    outcomeDays: [],
    departmentAlerts: [
      ...slots.flatMap((slot) => {
        const bucket = alerts.get(slot.code);
        return bucket ? [bucket] : [];
      }),
      ...Array.from(alerts.entries()).flatMap(([code, bucket]) =>
        slots.some((slot) => slot.code === code) ? [] : [bucket]
      ),
    ],
    transferRangeLabel: transferRange ? formatRangeLabel(transferRange.from, transferRange.to) : null,
    cardRangeLabel: formatCardRangeLabel(cardBounds.from, cardBounds.to),
  };
}
