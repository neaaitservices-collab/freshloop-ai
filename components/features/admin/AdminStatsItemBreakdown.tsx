'use client';

import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { StatsUnit } from '@/components/features/admin/AdminStatsByDepartment';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';
import {
  formatStatsItemDetail,
  formatVarianceItemMoney,
  type StatsItemBreakdown,
  type StatsItemRow,
} from '@/lib/domains/stats/statsItemBreakdowns';

const ITEMS_INITIAL = 10;

type DetailMode = 'cogs' | 'waste' | 'variance' | 'inventory';

function ItemBreakdownPanel({
  id,
  breakdown,
  unit,
  netSalesUsd,
  detailMode,
  emptyMessage,
  useVarianceMoney,
  plain,
}: {
  id: string;
  breakdown: StatsItemBreakdown;
  unit: StatsUnit;
  netSalesUsd: number | null;
  detailMode: DetailMode;
  emptyMessage: string;
  useVarianceMoney?: boolean;
  plain?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const empty = breakdown.items.length === 0;
  const visibleItems = showAll ? breakdown.items : breakdown.items.slice(0, ITEMS_INITIAL);
  const hiddenCount = breakdown.items.length - ITEMS_INITIAL;

  return (
    <div
      id={id}
      className={
        plain
          ? 'mt-1 mb-3'
          : 'mt-1 mb-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2'
      }
    >
      {empty ? (
        <p className="py-2 text-sm text-slate-400">{emptyMessage}</p>
      ) : (
        <>
          <ItemBreakdownList
            items={visibleItems}
            unit={unit}
            netSalesUsd={netSalesUsd}
            detailMode={detailMode}
            useVarianceMoney={useVarianceMoney}
          />
          {hiddenCount > 0 ? (
            <button
              type="button"
              className="min-h-11 text-xs font-bold text-slate-400 hover:text-slate-200"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'Show less' : `Show ${hiddenCount} more`}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function ItemBreakdownList({
  items,
  unit,
  netSalesUsd,
  detailMode,
  useVarianceMoney,
}: {
  items: readonly StatsItemRow[];
  unit: StatsUnit;
  netSalesUsd: number | null;
  detailMode: DetailMode;
  useVarianceMoney?: boolean;
}) {
  return (
    <ul role="list" className="divide-y divide-slate-800">
      {items.map((item) => {
        const pctBase = useVarianceMoney ? Math.abs(item.amount) : item.amount;
        const pctShare =
          unit === 'pct' && netSalesUsd != null && netSalesUsd > 0 ? (pctBase / netSalesUsd) * 100 : null;
        const amountLabel = useVarianceMoney
          ? formatVarianceItemMoney(item.amount)
          : formatStatsMoney(item.amount);
        return (
          <li key={item.id} className="flex min-h-11 items-start justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="min-w-0 truncate text-sm font-semibold text-slate-200">{item.name}</p>
              <p className="text-xs font-semibold text-slate-500">
                {formatStatsItemDetail(item, detailMode)}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-sm font-bold tabular-nums text-slate-100">{amountLabel}</p>
              {unit === 'pct' && pctShare != null ? (
                <p className="text-xs font-semibold text-slate-500">
                  {formatStatsPct(pctShare)} of net sales
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function AdminStatsItemBreakdownPnlRow({
  label,
  subLine,
  valueLabel,
  valueClassName,
  breakdown,
  unit,
  netSalesUsd,
  detailMode,
  emptyMessage,
  gpSubtotal,
}: {
  label: string;
  subLine?: string;
  valueLabel: string;
  valueClassName: string;
  breakdown: StatsItemBreakdown;
  unit: StatsUnit;
  netSalesUsd: number | null;
  detailMode: DetailMode;
  emptyMessage: string;
  gpSubtotal?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rowShell = gpSubtotal ? 'rounded-lg bg-slate-900/70 -mx-1.5 px-1.5' : '';

  return (
    <div className={`flex flex-col border-t border-slate-800 py-3.5 first:border-t-0 ${rowShell}`}>
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 items-start gap-2 text-left"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
          )}
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-slate-300">{label}</p>
            {subLine ? (
              <p className="pt-0.5 text-xs font-semibold text-slate-500">{subLine}</p>
            ) : null}
          </div>
        </button>
        <p
          className={`shrink-0 text-right text-xl font-black tracking-tight tabular-nums ${valueClassName}`}
        >
          {valueLabel}
        </p>
      </div>

      {open ? (
        <ItemBreakdownPanel
          id={panelId}
          breakdown={breakdown}
          unit={unit}
          netSalesUsd={netSalesUsd}
          detailMode={detailMode}
          emptyMessage={emptyMessage}
          useVarianceMoney={detailMode === 'variance'}
        />
      ) : null}
    </div>
  );
}

export function AdminStatsInventoryBreakdownTile({
  label,
  caption,
  valueLabel,
  open,
  onToggle,
  panelId,
}: {
  label: string;
  caption: string;
  valueLabel: string;
  open: boolean;
  onToggle: () => void;
  panelId: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-slate-800 py-3.5 first:border-t-0">
      <button
        type="button"
        className="flex min-h-11 min-w-0 flex-1 items-start gap-2 text-left"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={onToggle}
      >
        {open ? (
          <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
        ) : (
          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
        )}
        <span className="min-w-0">
          <span className="block text-[13px] font-bold text-slate-300">{label}</span>
          <span className="block pt-0.5 text-xs font-semibold text-slate-500">{caption}</span>
        </span>
      </button>
      <p className="shrink-0 text-right text-lg font-black tabular-nums text-slate-50">{valueLabel}</p>
    </div>
  );
}

export function AdminStatsItemBreakdownPanel({
  panelId,
  breakdown,
  unit,
  netSalesUsd,
  detailMode,
  emptyMessage,
  useVarianceMoney,
  className,
  plain,
}: {
  panelId: string;
  breakdown: StatsItemBreakdown;
  unit: StatsUnit;
  netSalesUsd: number | null;
  detailMode: DetailMode;
  emptyMessage: string;
  useVarianceMoney?: boolean;
  className?: string;
  plain?: boolean;
}) {
  return (
    <div className={className}>
      <ItemBreakdownPanel
        id={panelId}
        breakdown={breakdown}
        unit={unit}
        netSalesUsd={netSalesUsd}
        detailMode={detailMode}
        emptyMessage={emptyMessage}
        useVarianceMoney={useVarianceMoney}
        plain={plain}
      />
    </div>
  );
}
