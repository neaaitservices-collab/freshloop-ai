'use client';

import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { WasteSalesGoalCard } from '@/components/features/admin/WasteSemaphoreCard';
import { DashboardCard } from '@/components/features/admin/DashboardCard';
import { subscribeInventoryUpdated } from '@/lib/domains/inventory/inventoryMoveClient';
import { subscribeKpiUpdated } from '@/lib/domains/stats/kpiEvents';
import { adminPeriodRequest } from '@/lib/domains/stats/adminDateRange';
import {
  applyPeriodLoad,
  createPeriodLoader,
  figuresForSelectedPreset,
  periodRequestId,
  type PeriodRangeRequest,
  type TaggedPeriodFigures,
} from '@/lib/domains/stats/adminPeriodClient';
import { ADMIN_DATE_PRESETS } from '@/lib/domains/stats/storeTime';
import { FRESHLOOP_SETTINGS_UPDATED } from '@/lib/domains/stats/settingsEvents';
import type { DepartmentWasteRow, StoreStats } from '@/lib/domains/stats/storeStatsTypes';
import type { WasteKpiReport } from '@/lib/domains/inventory/ledger';
import {
  computeWastePctOfStockHandled,
  ledgerMoneyLabel,
  officialWastePctLabel,
} from '@/lib/domains/stats/wasteKpi';
/** Former <details> “Waste by department” section; collapsible dept stats live in AdminStatsByDepartment. */
import { AdminStatsByDepartment, StatsUnitToggle, type StatsUnit } from '@/components/features/admin/AdminStatsByDepartment';
import { AdminStatsReportActions } from '@/components/features/admin/AdminStatsReportActions';
import { AdminStatsReportView } from '@/components/features/admin/AdminStatsReportView';
import {
  departmentProfitability,
  formatStatsMoney,
  formatStatsPct,
  pctOfSales,
  storeProfitability,
  type StoreProfitability,
} from '@/lib/domains/stats/adminStatsProfitability';
import { buildStatsReportModel } from '@/lib/domains/stats/adminStatsReportExport';
import { formatAdminRangeLabel, presetRange } from '@/lib/domains/stats/storeTime';
import { countReportDateTimeLabel } from '@/lib/domains/inventory/countSessions/countReportText';
import { cn } from '@/lib/utils/cn';
import { formatCadDigits } from '@/lib/utils/money';
import { useRole } from '@/components/auth/RoleProvider';
import { AllStoresStatsPanel } from '@/components/features/admin/AllStoresStatsPanel';
import { AllStoresViewSwitch, type AllStoresView } from '@/components/features/admin/AllStoresViewSwitch';
import { AllStoresInventoryPanel } from '@/components/features/admin/AllStoresInventoryPanel';
import { AllStoresInvoicesPanel } from '@/components/features/admin/AllStoresInvoicesPanel';

/**
 * A null waste percent on a loaded KPI is intentional (sales under the floor).
 * Do not replace it with the stats copy.
 */
/** Pending while the loaded waste KPI belongs to a different range than the chip. */
export function wastePctPendingForRange(
  selectedRangeId: string,
  wasteRangeId: string | null | undefined
): boolean {
  return wasteRangeId == null || wasteRangeId !== selectedRangeId;
}

export function scorecardWastePct(
  wasteKpi: { wastePct: number | null } | null | undefined,
  statsWastePct: number | null | undefined
): number | null {
  return wasteKpi ? wasteKpi.wastePct : (statsWastePct ?? null);
}

export function formatScoreMoney(value: number, digits: 0 | 2): string {
  return formatCadDigits(value, digits);
}

function Pulse() {
  return <span className="inline-block h-6 w-16 animate-pulse rounded bg-slate-800" aria-hidden />;
}

function Row({
  label,
  detail,
  value,
}: {
  label: string;
  detail?: string;
  value: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-slate-800 py-3.5">
      <div className="min-w-0">
        <p className="text-[13px] font-bold text-slate-300">{label}</p>
        {detail ? <p className="pt-0.5 text-xs font-semibold text-slate-500">{detail}</p> : null}
      </div>
      <div className="shrink-0 text-right text-xl font-black tracking-tight tabular-nums text-slate-50">{value}</div>
    </div>
  );
}

export function WasteByDepartmentTable({
  rows,
  pending,
}: {
  rows: DepartmentWasteRow[] | null;
  pending: boolean;
}) {
  if (pending || rows == null) {
    return <div className="mt-3 h-16 animate-pulse rounded-lg bg-slate-800" aria-hidden />;
  }
  if (rows.length === 0) {
    return <p className="mt-3 text-sm text-slate-400">No department waste in this range.</p>;
  }
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[16rem] text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wider text-slate-500">
            <th className="py-2 pr-3 font-bold">Department</th>
            <th className="py-2 font-bold text-right">Waste</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-slate-800">
              <td className="py-3 pr-3 font-semibold text-slate-100">{row.label}</td>
              <td className="py-3 text-right font-mono font-bold tabular-nums text-slate-100">
                {formatScoreMoney(row.dollars, 2)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function countVarianceNetLabel(net: number): string {
  if (net === 0) return formatScoreMoney(0, 2);
  const magnitude = formatScoreMoney(Math.abs(net), 2);
  return net > 0 ? `+${magnitude}` : `−${magnitude}`;
}

function HighlightRow({
  label,
  detail,
  value,
}: {
  label: string;
  detail: string;
  value: ReactNode;
}) {
  return (
    <div className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-3">
      <div className="min-w-0">
        <p className="text-[13px] font-bold text-emerald-100">{label}</p>
        <p className="text-xs font-semibold text-emerald-200/70">{detail}</p>
      </div>
      <div className="shrink-0 text-right text-xl font-black tabular-nums text-emerald-200">{value}</div>
    </div>
  );
}

function BreakdownToggle({
  open,
  onToggle,
  controlsId,
}: {
  open: boolean;
  onToggle: () => void;
  controlsId: string;
}) {
  return (
    <div className="mt-3 border-t border-slate-800 pt-3">
      <button
        type="button"
        className="flex min-h-11 w-full items-start gap-2 text-left"
        aria-expanded={open}
        aria-controls={controlsId}
        onClick={onToggle}
      >
        {open ? (
          <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
        ) : (
          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
        )}
        <span className="min-w-0">
          <span className="block text-sm font-black text-slate-50">Breakdown</span>
          <span className="block text-xs font-semibold text-slate-500">
            Inventory · Discard/Scrap · Count · Rescued
          </span>
        </span>
      </button>
    </div>
  );
}

export function StatsScorecardRows({
  rescued,
  inventoryValue,
  sales,
  periodPending,
  wastePctStockHandled = null,
  totalWasteValue = null,
  unexplainedLossLastCount = null,
  countLossDollars = null,
  countGainDollars = null,
  unit = 'usd',
  profitability = null,
  defaultBreakdownOpen = false,
}: {
  rescued: number | null;
  /** Live on-hand dollars. Not the date-range rescued or sales figure. */
  inventoryValue: number | null;
  sales: number | null;
  periodPending: boolean;
  wastePctStockHandled?: number | null;
  totalWasteValue?: number | null;
  /** Undefined while stats are loading; null when the metric could not be loaded. */
  unexplainedLossLastCount?: number | null;
  countLossDollars?: number | null;
  countGainDollars?: number | null;
  unit?: StatsUnit;
  profitability?: StoreProfitability | null;
  defaultBreakdownOpen?: boolean;
}) {
  const [breakdownOpen, setBreakdownOpen] = useState(defaultBreakdownOpen);
  const breakdownId = useId();
  const countVariancePending = periodPending;
  const countVarianceUnavailable = countLossDollars == null || countGainDollars == null;
  const countVarianceNet = countVarianceUnavailable
    ? null
    : Number((countGainDollars - countLossDollars).toFixed(2));
  const lossLabel = countLossDollars == null ? '—' : formatScoreMoney(countLossDollars, 2);
  const gainLabel = countGainDollars == null ? '—' : formatScoreMoney(countGainDollars, 2);
  const countVarianceDetail = countVarianceUnavailable
    ? 'Counts approved in this range'
    : `Loss ${lossLabel} · Gain ${gainLabel} · counts approved in range`;

  const valueFor = (usd: number | null, pct: number | null, forceDash = false) => {
    if (periodPending) return <Pulse />;
    if (forceDash) return '—';
    return unit === 'usd' ? formatStatsMoney(usd) : formatStatsPct(pct);
  };

  const classicRows = (
    <>
      <Row
        label="Inventory value"
        detail="On hand now"
        value={inventoryValue == null ? <Pulse /> : formatScoreMoney(inventoryValue, 2)}
      />
      <Row
        label="Sales"
        detail="Subtracted from main inventory"
        value={periodPending ? <Pulse /> : sales == null ? ledgerMoneyLabel(sales) : formatScoreMoney(sales, 2)}
      />
      <Row
        label="Unexplained loss (last count)"
        detail="COUNT_LOSS since the latest approved session"
        value={
          unexplainedLossLastCount === undefined ? (
            <Pulse />
          ) : unexplainedLossLastCount === null ? (
            '—'
          ) : (
            formatScoreMoney(unexplainedLossLastCount, 2)
          )
        }
      />
      <Row
        label="Count variance (net)"
        detail={countVarianceDetail}
        value={
          countVariancePending ? (
            <Pulse />
          ) : countVarianceUnavailable || countVarianceNet == null ? (
            '—'
          ) : (
            countVarianceNetLabel(countVarianceNet)
          )
        }
      />
      <Row
        label="Waste % of stock handled"
        detail={
          totalWasteValue != null
            ? `${formatScoreMoney(totalWasteValue, 2)} waste ÷ on-hand + transfers at cost`
            : 'Waste $ ÷ (on-hand at cost + transfers to production at cost)'
        }
        value={periodPending ? <Pulse /> : officialWastePctLabel(wastePctStockHandled)}
      />
      <div className="border-t border-slate-800 pb-2 pt-3">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Rescued</p>
        <p className="pt-1 text-lg font-black tracking-tight text-emerald-400">
          {periodPending || rescued == null ? <Pulse /> : formatScoreMoney(rescued, 0)}
        </p>
      </div>
    </>
  );

  if (!profitability) return <div>{classicRows}</div>;

  const p = profitability;
  const knownWasteDetail =
    p.discardCost != null && p.scrapCost != null
      ? unit === 'usd'
        ? `Product discard ${formatStatsMoney(p.discardCost)} · Scrap buckets ${formatStatsMoney(p.scrapCost)}`
        : `Product discard ${formatStatsPct(pctOfSales(sales ?? 0, p.discardCost ?? 0))} · Scrap ${formatStatsPct(pctOfSales(sales ?? 0, p.scrapCost ?? 0))}`
      : 'Discard and scrap at cost in range';

  const countDetailUsd = countVarianceUnavailable
    ? countVarianceDetail
    : `Loss ${lossLabel} · Gain ${gainLabel} · counts approved in range`;
  const countDetail =
    unit === 'usd'
      ? countDetailUsd
      : `Loss ${formatStatsPct(pctOfSales(sales ?? 0, countLossDollars ?? 0))} · Gain ${formatStatsPct(pctOfSales(sales ?? 0, countGainDollars ?? 0))} · counts approved in range`;

  const wasteCountParts: string[] = [];
  if (p.knownWasteCost != null) {
    wasteCountParts.push(`Waste ${formatStatsMoney(p.knownWasteCost)}`);
  }
  if (p.netCountLoss != null) {
    wasteCountParts.push(`Count loss ${formatStatsMoney(p.netCountLoss)}`);
  }
  const wasteCountDetail =
    wasteCountParts.length === 0
      ? '—'
      : wasteCountParts.length === 2
        ? `${wasteCountParts[0]} + ${wasteCountParts[1]}`
        : wasteCountParts[0];

  const shrinkDetail =
    unit === 'usd' ? wasteCountDetail : `${wasteCountDetail} · ${p.shrinkBasisLabel}`;

  const grossMarginPct = pctOfSales(sales ?? 0, p.grossProfit ?? 0);
  const grossProfitDetail =
    p.costCoveragePct != null && p.costCoveragePct < 99.5
      ? `Margin covers ${formatStatsPct(p.costCoveragePct)} of sales (items with a cost)`
      : unit === 'usd'
        ? `${formatStatsPct(grossMarginPct)} margin · before shrink`
        : `${formatStatsMoney(p.grossProfit)} · before shrink`;

  const salesDetail = unit === 'pct' ? 'Base for all % figures' : 'Net sales in range';

  return (
    <div>
      <Row
        label="Sales"
        detail={salesDetail}
        value={periodPending ? <Pulse /> : sales == null ? ledgerMoneyLabel(sales) : formatScoreMoney(sales, 2)}
      />
      <Row label="Gross profit" detail={grossProfitDetail} value={valueFor(p.grossProfit, grossMarginPct)} />
      <Row
        label="Total shrink"
        detail={shrinkDetail}
        value={
          periodPending ? (
            <Pulse />
          ) : (
            <span className="inline-flex flex-col items-end gap-1">
              <span>{unit === 'usd' ? formatStatsMoney(p.totalShrinkCost) : formatStatsPct(p.shrinkPct)}</span>
              {p.shrinkMode === 'pilot' ? (
                <span className="rounded bg-amber-950 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                  PILOT
                </span>
              ) : null}
            </span>
          )
        }
      />
      <HighlightRow
        label="Gross profit after shrink"
        detail="Excl. Rescued · excl. rent/labour"
        value={valueFor(p.grossProfitAfterShrink, p.adjustedGrossMarginPct)}
      />
      <BreakdownToggle
        open={breakdownOpen}
        onToggle={() => setBreakdownOpen((v) => !v)}
        controlsId={breakdownId}
      />
      {breakdownOpen ? (
        <div id={breakdownId}>
          <Row
            label="Inventory value"
            detail={unit === 'pct' ? 'Not a % metric' : 'On hand now'}
            value={
              inventoryValue == null ? <Pulse /> : unit === 'pct' ? '—' : formatScoreMoney(inventoryValue, 2)
            }
          />
          <Row
            label="Known waste"
            detail={knownWasteDetail}
            value={valueFor(p.knownWasteCost, pctOfSales(sales ?? 0, p.knownWasteCost ?? 0))}
          />
          <Row
            label="Count variance (net)"
            detail={countDetail}
            value={
              countVariancePending ? (
                <Pulse />
              ) : countVarianceUnavailable || countVarianceNet == null ? (
                '—'
              ) : unit === 'usd' ? (
                countVarianceNetLabel(countVarianceNet)
              ) : (
                formatStatsPct(pctOfSales(sales ?? 0, countVarianceNet))
              )
            }
          />
          <Row
            label="Unexplained loss (last count)"
            detail="Memo · already inside count variance · not added to shrink"
            value={
              unexplainedLossLastCount === undefined ? (
                <Pulse />
              ) : unit === 'usd' ? (
                unexplainedLossLastCount === null ? (
                  '—'
                ) : (
                  formatScoreMoney(unexplainedLossLastCount, 2)
                )
              ) : (
                formatStatsPct(pctOfSales(sales ?? 0, unexplainedLossLastCount ?? 0))
              )
            }
          />
          <Row
            label="Waste % of stock handled"
            detail={
              totalWasteValue != null
                ? `${formatScoreMoney(totalWasteValue, 2)} waste ÷ on-hand + transfers at cost`
                : 'Waste $ ÷ (on-hand at cost + transfers to production at cost)'
            }
            value={periodPending ? <Pulse /> : officialWastePctLabel(wastePctStockHandled)}
          />
          <div className="border-t border-slate-800 pb-2 pt-3">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Rescued (memo · outside P&amp;L)</p>
            <p className="pt-1 text-lg font-black tracking-tight text-emerald-400">
              {periodPending || rescued == null ? (
                <Pulse />
              ) : unit === 'usd' ? (
                formatScoreMoney(rescued, 0)
              ) : (
                formatStatsPct(p.recoveryRatePct)
              )}
            </p>
            {periodPending || rescued == null ? null : unit === 'usd' ? (
              <p className="pt-1 text-xs font-semibold text-slate-500">
                Recovery rate {formatStatsPct(p.recoveryRatePct)}
              </p>
            ) : (
              <p className="pt-1 text-xs font-semibold text-slate-500">Recovery rate · of waste + rescued</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AdminStatsLive({
  stats,
  wasteKpi = null,
  wasteRangeId = null,
  inventoryValue = null,
}: {
  stats: StoreStats | null;
  wasteKpi?: WasteKpiReport | null;
  wasteRangeId?: string | null;
  inventoryValue?: number | null;
}) {
  const { activeUser } = useRole();
  const [adminStatsScope, setAdminStatsScope] = useState<'all' | string | null>(null);
  const [adminStoreCount, setAdminStoreCount] = useState(0);
  const params = useSearchParams();
  const presetParam = params.get('preset');
  const fromParam = params.get('from');
  const toParam = params.get('to');
  const request = useMemo(
    () => adminPeriodRequest({ preset: presetParam, from: fromParam, to: toParam }),
    [presetParam, fromParam, toParam]
  );
  const preset = periodRequestId(request);
  const loaderRef = useRef<ReturnType<typeof createPeriodLoader> | null>(null);
  if (!loaderRef.current) loaderRef.current = createPeriodLoader();
  const loader = loaderRef.current;
  const [figures, setFigures] = useState<TaggedPeriodFigures | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unit, setUnit] = useState<StatsUnit>('usd');
  const [statsOpen, setStatsOpen] = useState(true);
  const statsBodyId = useId();
  const [storeMeta, setStoreMeta] = useState<{ storeName: string; countReportEmail: string | null }>({
    storeName: 'Store',
    countReportEmail: null,
  });
  const requestRef = useRef(request);
  const selectedRef = useRef(preset);
  const figuresRef = useRef(figures);
  requestRef.current = request;
  selectedRef.current = preset;
  figuresRef.current = figures;
  const onHand = inventoryValue ?? stats?.inventoryValue ?? null;
  const visibleFigures = figuresForSelectedPreset(preset, figures);
  const showingSameChip = refreshing && visibleFigures != null;

  const loadPreset = useCallback(
    async (next: PeriodRangeRequest) => {
      const id = periodRequestId(next);
      const cached = loader.peek(next);
      if (cached) {
        const applied = applyPeriodLoad(id, figuresRef.current, {
          ok: true,
          preset: id,
          figures: cached,
        });
        setFigures(applied.figures);
        setRefreshing(false);
        setError(null);
        return;
      }
      setRefreshing(true);
      setError(null);
      const result = await loader.load(next);
      if (selectedRef.current !== id) return;
      const applied = applyPeriodLoad(id, figuresRef.current, result);
      if (applied.ignored) return;
      setFigures(applied.figures);
      setError(applied.error);
      setRefreshing(false);
    },
    [loader]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await loadPreset(request);
      if (cancelled) return;
      await Promise.all(
        ADMIN_DATE_PRESETS.filter((item) => item !== preset).map((item) => loader.prefetch(item))
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [preset, request, loadPreset, loader]);

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        loader.invalidate();
        void loadPreset(requestRef.current);
      }, 350);
    };
    const unsubInventory = subscribeInventoryUpdated((detail) => {
      if (detail?.skipStatsRefresh) return;
      schedule();
    });
    const unsubKpi = subscribeKpiUpdated(schedule);
    window.addEventListener(FRESHLOOP_SETTINGS_UPDATED, schedule);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubInventory();
      unsubKpi();
      window.removeEventListener(FRESHLOOP_SETTINGS_UPDATED, schedule);
      loader.abort();
    };
  }, [loadPreset, loader]);

  useEffect(() => {
    if (activeUser?.role !== 'ADMIN') {
      setAdminStatsScope(null);
      setAdminStoreCount(0);
      return;
    }
    let cancelled = false;
    void fetch('/api/admin/stores/active', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json() as Promise<{
          success?: boolean;
          statsScope?: string;
          stores?: { id: string }[];
        }>;
      })
      .then((json) => {
        if (cancelled || !json?.success) return;
        setAdminStoreCount(json.stores?.length ?? 0);
        setAdminStatsScope(json.statsScope === 'all' ? 'all' : (json.statsScope ?? null));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeUser?.role]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/admin/settings', { cache: 'no-store' });
        const json = (await res.json().catch(() => null)) as {
          settings?: { storeName?: string; countReportEmail?: string | null };
        } | null;
        if (cancelled) return;
        setStoreMeta({
          storeName: json?.settings?.storeName?.trim() || 'Store',
          countReportEmail: json?.settings?.countReportEmail ?? null,
        });
      } catch {
        /* tolerate failure */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const periodBounds = useMemo(() => {
    if (typeof request === 'string') return presetRange(request, new Date());
    return { from: request.from, to: request.to };
  }, [request]);
  const periodLabel = formatAdminRangeLabel(periodBounds.from, periodBounds.to);

  const knownWasteCost = useMemo(() => {
    const rows = visibleFigures?.wasteByDepartment;
    if (!rows) return null;
    return Number(rows.reduce((sum, row) => sum + row.dollars, 0).toFixed(2));
  }, [visibleFigures?.wasteByDepartment]);

  const stockHandled =
    onHand != null && visibleFigures
      ? onHand + (visibleFigures.productionTransfersAtCost ?? 0)
      : null;

  const profitability = useMemo(
    () =>
      storeProfitability({
        sales: visibleFigures?.sales ?? null,
        departments: visibleFigures?.statsByDepartment,
        knownWasteCost,
        countLossDollars: visibleFigures?.countLossDollars ?? null,
        countGainDollars: visibleFigures?.countGainDollars ?? null,
        stockHandled,
        rescuedTotal: visibleFigures?.rescuedValue ?? null,
      }),
    [visibleFigures, knownWasteCost, stockHandled]
  );

  const departmentRows = useMemo(() => {
    if (!visibleFigures) return null;
    const storeSales = visibleFigures.sales ?? 0;
    if (visibleFigures.statsByDepartment) {
      return visibleFigures.statsByDepartment
        .filter(
          (row) =>
            row.sales !== 0 ||
            row.discardDollars !== 0 ||
            row.scrapDollars !== 0 ||
            row.marginSales !== 0
        )
        .map((row) => departmentProfitability(row, storeSales));
    }
    return visibleFigures.wasteByDepartment.map((row) =>
      departmentProfitability(
        {
          id: row.id,
          label: row.label,
          sales: 0,
          marginSales: 0,
          cogs: 0,
          discardDollars: row.dollars,
          scrapDollars: 0,
        },
        storeSales
      )
    );
  }, [visibleFigures]);

  const departmentSalesAvailable = visibleFigures?.statsByDepartment != null;

  const targetWastePct = wasteKpi?.targetWastePct ?? stats?.targetWastePct ?? 2.5;
  const wasteDollars = wasteKpi?.totalWasteValue ?? stats?.totalWasteValue ?? null;
  const wastePctStockHandled =
    wasteDollars == null
      ? null
      : computeWastePctOfStockHandled(
          wasteDollars,
          onHand ?? 0,
          visibleFigures?.productionTransfersAtCost ?? 0
        );

  const periodPending = visibleFigures == null;
  const wastePctPending = wastePctPendingForRange(preset, wasteRangeId);
  const wastePct = scorecardWastePct(wasteKpi, stats?.wastePct);

  const allStoresMode =
    activeUser?.role === 'ADMIN' && adminStatsScope === 'all' && adminStoreCount >= 2;
  const allViewParam = params.get('allView');
  const allView: AllStoresView =
    allStoresMode && (allViewParam === 'inventory' || allViewParam === 'invoices')
      ? allViewParam
      : 'stores';

  const reportModel = useMemo(() => {
    if (periodPending || !visibleFigures) return null;
    return buildStatsReportModel({
      storeName: storeMeta.storeName,
      periodLabel,
      printedAtLabel: countReportDateTimeLabel(new Date().toISOString()),
      profitability,
      departments: departmentRows ?? [],
      inventoryValue: onHand,
      wastePctStockHandled:
        wasteDollars == null
          ? null
          : computeWastePctOfStockHandled(wasteDollars, onHand ?? 0, visibleFigures.productionTransfersAtCost ?? 0),
      unexplainedLoss: stats?.unexplainedLossLastCount ?? null,
      rescued: visibleFigures.rescuedValue,
      sales: visibleFigures.sales,
    });
  }, [
    periodPending,
    visibleFigures,
    storeMeta.storeName,
    periodLabel,
    profitability,
    departmentRows,
    onHand,
    wasteDollars,
    stats?.unexplainedLossLastCount,
  ]);

  if (allStoresMode && allView === 'inventory') {
    return (
      <div className="space-y-4">
        <AllStoresViewSwitch active={allView} />
        <AllStoresInventoryPanel />
      </div>
    );
  }

  if (allStoresMode && allView === 'invoices') {
    return (
      <div className="space-y-4">
        <AllStoresViewSwitch active={allView} />
        <AllStoresInvoicesPanel />
      </div>
    );
  }

  return (
    <div className="space-y-4" aria-busy={showingSameChip || undefined}>
      {allStoresMode ? <AllStoresViewSwitch active={allView} /> : null}
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-rose-900/50 bg-rose-950/30 px-3 py-2 text-sm font-semibold text-rose-100"
        >
          {error}
        </p>
      ) : null}
      <DashboardCard className="p-0" aria-label="Waste vs sales">
        <WasteSalesGoalCard
          wastePct={wastePctPending ? null : wastePct}
          targetWastePct={targetWastePct}
          pending={wastePctPending || periodPending}
        />
      </DashboardCard>
      <DashboardCard className="p-4" aria-label="Stats">
        {activeUser?.role === 'ADMIN' && adminStatsScope === 'all' && adminStoreCount >= 2 ? (
          <AllStoresStatsPanel request={request} />
        ) : null}
        <header className="flex items-start justify-between gap-3 pb-1">
          <div className="min-w-0 flex-1">
            <h2 className="m-0">
              <button
                type="button"
                onClick={() => setStatsOpen((o) => !o)}
                aria-expanded={statsOpen}
                aria-controls={statsBodyId}
                className="flex min-h-11 w-full items-start gap-2 text-left"
              >
                {statsOpen ? (
                  <ChevronDown className="mt-1.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                ) : (
                  <ChevronRight className="mt-1.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                )}
                <span className="min-w-0">
                  <span className="block pt-1 text-base font-black text-slate-50">Stats</span>
                  <span className="block text-xs font-semibold text-slate-500">{periodLabel}</span>
                </span>
              </button>
            </h2>
            {showingSameChip ? (
              <p className="text-xs font-semibold text-slate-500" role="status">
                Updating
              </p>
            ) : null}
          </div>
          {statsOpen ? <StatsUnitToggle unit={unit} onChange={setUnit} /> : null}
        </header>
        {statsOpen ? (
          <div id={statsBodyId}>
            {reportModel ? (
              <AdminStatsReportActions model={reportModel} defaultEmail={storeMeta.countReportEmail} />
            ) : null}
            <div className={cn(showingSameChip && 'opacity-80')}>
              {reportModel ? (
                <AdminStatsReportView
                  model={reportModel}
                  unit={unit}
                  netSalesBreakdown={visibleFigures?.netSalesBreakdown}
                  cogsByItem={visibleFigures?.cogsByItem}
                  knownWasteByItem={visibleFigures?.knownWasteByItem}
                  countVarianceByItem={visibleFigures?.countVarianceByItem}
                  inventoryByItem={visibleFigures?.inventoryByItem}
                />
              ) : (
                <StatsScorecardRows
                  periodPending={periodPending}
                  rescued={visibleFigures?.rescuedValue ?? null}
                  inventoryValue={onHand}
                  sales={visibleFigures?.sales ?? null}
                  wastePctStockHandled={wastePctStockHandled}
                  totalWasteValue={wasteDollars}
                  unexplainedLossLastCount={stats ? stats.unexplainedLossLastCount : undefined}
                  countLossDollars={visibleFigures?.countLossDollars ?? null}
                  countGainDollars={visibleFigures?.countGainDollars ?? null}
                  unit={unit}
                  profitability={periodPending ? null : profitability}
                />
              )}
            </div>
          </div>
        ) : null}
      </DashboardCard>
      <AdminStatsByDepartment
        rows={departmentRows}
        storeSales={visibleFigures?.sales ?? 0}
        pending={periodPending}
        unit={unit}
        onUnitChange={setUnit}
        departmentSalesAvailable={departmentSalesAvailable}
        periodLabel={periodLabel}
      />
    </div>
  );
}

export function AdminStatsCard(props: {
  stats: StoreStats | null;
  wasteKpi?: WasteKpiReport | null;
  wasteRangeId?: string | null;
  inventoryValue?: number | null;
}) {
  return (
    <Suspense
      fallback={
        <DashboardCard className="p-4" aria-label="Stats" aria-busy="true">
          <h2 className="pt-1 text-base font-black text-slate-50">Stats</h2>
        </DashboardCard>
      }
    >
      <AdminStatsLive {...props} />
    </Suspense>
  );
}