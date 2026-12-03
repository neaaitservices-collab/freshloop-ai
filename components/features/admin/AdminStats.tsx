'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import { cn } from '@/lib/utils/cn';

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
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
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
      <div className="shrink-0 text-right text-xl font-black tracking-tight text-slate-50">{value}</div>
    </div>
  );
}

function TodayWasteByDepartment({
  rows,
  pending,
}: {
  rows: DepartmentWasteRow[] | null;
  pending: boolean;
}) {
  if (pending || rows == null) {
    return (
      <Row
        label="Today's waste $ by department"
        detail="Discard and scrap at cost"
        value={<Pulse />}
      />
    );
  }
  if (rows.length === 0) {
    return (
      <Row
        label="Today's waste $ by department"
        detail="Discard and scrap at cost"
        value="—"
      />
    );
  }
  return (
    <div className="border-t border-slate-800 py-3.5">
      <p className="text-[13px] font-bold text-slate-300">Today's waste $ by department</p>
      <p className="pt-0.5 text-xs font-semibold text-slate-500">Scrap folds into Kitchen</p>
      <ul className="mt-2 space-y-1.5">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="font-semibold text-slate-400">{row.label}</span>
            <span className="font-mono font-bold tabular-nums text-slate-100">
              {formatScoreMoney(row.dollars, 2)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StatsScorecardRows({
  rescued,
  inventoryValue,
  sales,
  periodPending,
  wastePct = null,
  wastePctPending = false,
  targetWastePct = 2.5,
  wastePctStockHandled = null,
  wasteByDepartment = null,
  showTodayWasteByDept = false,
  totalWasteValue = null,
}: {
  rescued: number | null;
  /** Live on-hand dollars. Not the date-range rescued or sales figure. */
  inventoryValue: number | null;
  sales: number | null;
  periodPending: boolean;
  wastePct?: number | null;
  wastePctPending?: boolean;
  targetWastePct?: number;
  wastePctStockHandled?: number | null;
  wasteByDepartment?: DepartmentWasteRow[] | null;
  showTodayWasteByDept?: boolean;
  totalWasteValue?: number | null;
}) {
  return (
    <div>
      <WasteSalesGoalCard
        wastePct={wastePctPending ? null : wastePct}
        targetWastePct={targetWastePct}
        pending={wastePctPending || periodPending}
      />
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
        label="Waste"
        detail="Ledger waste ÷ sales"
        value={wastePctPending ? <Pulse /> : officialWastePctLabel(wastePct)}
      />
      <Row
        label="Waste % of stock handled"
        detail={
          totalWasteValue != null
            ? `${formatScoreMoney(totalWasteValue, 2)} waste ÷ on-hand + transfers at cost`
            : 'Waste $ ÷ (on-hand at cost + transfers to production at cost)'
        }
        value={
          wastePctPending || periodPending
            ? <Pulse />
            : officialWastePctLabel(wastePctStockHandled)
        }
      />
      {showTodayWasteByDept ? (
        <TodayWasteByDepartment rows={wasteByDepartment} pending={periodPending} />
      ) : null}
      <div className="border-t border-slate-800 pb-2 pt-3">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Rescued</p>
        <p className="pt-1 text-lg font-black tracking-tight text-emerald-400">
          {periodPending || rescued == null ? <Pulse /> : formatScoreMoney(rescued, 0)}
        </p>
      </div>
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

  return (
    <DashboardCard className="p-4" aria-label="Stats" aria-busy={showingSameChip || undefined}>
      <header className="flex items-start justify-between gap-3 pb-1">
        <div>
          <h2 className="pt-1 text-base font-black text-slate-50">Stats</h2>
          {showingSameChip ? (
            <p className="text-xs font-semibold text-slate-500" role="status">
              Updating
            </p>
          ) : null}
        </div>
      </header>
      {error ? (
        <p
          role="alert"
          className="mb-2 rounded-xl border border-rose-900/50 bg-rose-950/30 px-3 py-2 text-sm font-semibold text-rose-100"
        >
          {error}
        </p>
      ) : null}
      <div className={cn(showingSameChip && 'opacity-80')}>
        <StatsScorecardRows
          periodPending={visibleFigures == null}
          rescued={visibleFigures?.rescuedValue ?? null}
          inventoryValue={onHand}
          sales={visibleFigures?.sales ?? null}
          wastePct={scorecardWastePct(wasteKpi, stats?.wastePct)}
          wastePctPending={wastePctPendingForRange(preset, wasteRangeId)}
          targetWastePct={targetWastePct}
          wastePctStockHandled={wastePctStockHandled}
          wasteByDepartment={visibleFigures?.wasteByDepartment ?? null}
          showTodayWasteByDept={preset === 'today'}
          totalWasteValue={wasteDollars}
        />
      </div>
    </DashboardCard>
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