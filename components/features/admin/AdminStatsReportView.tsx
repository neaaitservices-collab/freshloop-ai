'use client';

import { Fragment, useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  statsReportBalanceMemoItems,
  statsReportPrintPnlRows,
  type StatsReportModel,
} from '@/lib/domains/stats/adminStatsReportExport';
import { AdminStatsNetSalesBreakdown } from '@/components/features/admin/AdminStatsNetSalesBreakdown';
import {
  AdminStatsInventoryBreakdownTile,
  AdminStatsItemBreakdownPanel,
  AdminStatsItemBreakdownPnlRow,
} from '@/components/features/admin/AdminStatsItemBreakdown';
import { AdminStatsShrinkBreakdown } from '@/components/features/admin/AdminStatsShrinkBreakdown';
import type { StatsUnit } from '@/components/features/admin/AdminStatsByDepartment';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';
import { buildAdminStatsShrinkBreakdown } from '@/lib/domains/stats/adminStatsShrinkBreakdown';
import type { NetSalesBreakdown } from '@/lib/domains/stats/netSalesBreakdown';
import type { StatsItemBreakdown } from '@/lib/domains/stats/statsItemBreakdowns';

const SHRINK_EXPORT_SUBLINE_KEYS = new Set(['productDiscard', 'scrapBuckets', 'netCountLoss']);

function valueClass(row: ReturnType<typeof statsReportPrintPnlRows>[number]): string {
  if (row.key === 'grossProfit') return 'text-emerald-300';
  if (row.key === 'shrink') return 'text-amber-300';
  if ((row.usd != null && row.usd < 0) || (row.pct != null && row.pct < 0)) return 'text-rose-300';
  return 'text-slate-50';
}

function formatRowValue(
  row: ReturnType<typeof statsReportPrintPnlRows>[number],
  unit: StatsUnit
): string {
  if (unit === 'usd') return formatStatsMoney(row.usd);
  if (row.key === 'netSales') return formatStatsMoney(row.usd);
  return formatStatsPct(row.pct);
}

export function AdminStatsReportView({
  model,
  unit,
  netSalesBreakdown,
  cogsByItem,
  knownWasteByItem,
  countVarianceByItem: _countVarianceByItem,
  inventoryByItem,
}: {
  model: StatsReportModel;
  unit: StatsUnit;
  netSalesBreakdown?: NetSalesBreakdown | null;
  cogsByItem?: StatsItemBreakdown | null;
  knownWasteByItem?: StatsItemBreakdown | null;
  countVarianceByItem?: StatsItemBreakdown | null;
  inventoryByItem?: StatsItemBreakdown | null;
}) {
  const pnlRows = statsReportPrintPnlRows(model);
  const balanceItems = statsReportBalanceMemoItems(model);
  const netSalesUsd = pnlRows.find((row) => row.key === 'netSales')?.usd ?? null;
  const shrinkBreakdown = buildAdminStatsShrinkBreakdown(model, knownWasteByItem);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [shrinkOpen, setShrinkOpen] = useState(false);
  const inventoryPanelId = useId();
  const shrinkPanelId = useId();

  return (
    <div>
      <p className="pt-1 text-[11px] font-black uppercase tracking-wider text-slate-500">
        1. General Store Metrics (P&amp;L)
      </p>
      {pnlRows.map((row) => {
        if (SHRINK_EXPORT_SUBLINE_KEYS.has(row.key)) return null;

        if (row.key === 'grossProfitAfterShrink') {
          const negative = row.usd != null && row.usd < 0;
          return (
            <div
              key={row.key}
              className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-3"
            >
              <div className="min-w-0">
                <p className="text-[13px] font-bold text-emerald-100">{row.label}</p>
                <p className="text-xs font-semibold text-emerald-200/70">Excl. rent/labour</p>
              </div>
              <p
                className={`shrink-0 text-right text-xl font-black tabular-nums ${negative ? 'text-rose-300' : 'text-emerald-200'}`}
              >
                {formatRowValue(row, unit)}
              </p>
            </div>
          );
        }

        if (row.key === 'netSales' && netSalesBreakdown) {
          return (
            <AdminStatsNetSalesBreakdown
              key={row.key}
              label={row.label}
              subLine={row.subLine}
              valueLabel={formatRowValue(row, unit)}
              valueClassName={valueClass(row)}
              netSalesUsd={row.usd}
              breakdown={netSalesBreakdown}
              unit={unit}
            />
          );
        }

        if (row.key === 'cogs' && cogsByItem) {
          return (
            <AdminStatsItemBreakdownPnlRow
              key={row.key}
              label={row.label}
              subLine={row.subLine}
              valueLabel={formatRowValue(row, unit)}
              valueClassName={valueClass(row)}
              breakdown={cogsByItem}
              unit={unit}
              netSalesUsd={netSalesUsd}
              detailMode="cogs"
              emptyMessage="No item costs recorded in this period."
            />
          );
        }

        if (row.key === 'shrink') {
          return (
            <div
              key={row.key}
              className="flex flex-col border-t border-slate-800 py-3.5 first:border-t-0"
            >
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  className="flex min-h-11 min-w-0 flex-1 items-start gap-2 text-left"
                  aria-expanded={shrinkOpen}
                  aria-controls={shrinkPanelId}
                  onClick={() => setShrinkOpen((v) => !v)}
                >
                  {shrinkOpen ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                  )}
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-slate-300">Shrink</p>
                    <p className="pt-0.5 text-xs font-semibold text-slate-500">
                      Discarded items + scraps + count loss
                    </p>
                  </div>
                </button>
                <div className="shrink-0 text-right">
                  <p className={`text-xl font-black tracking-tight tabular-nums ${valueClass(row)}`}>
                    {formatRowValue(row, unit)}
                  </p>
                  {row.pilot ? (
                    <span className="mt-1 inline-block rounded bg-amber-950 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                      PILOT
                    </span>
                  ) : null}
                </div>
              </div>
              {shrinkOpen ? (
                <AdminStatsShrinkBreakdown breakdown={shrinkBreakdown} panelId={shrinkPanelId} />
              ) : null}
            </div>
          );
        }

        const gpSubtotal = row.key === 'grossProfit';
        return (
          <div
            key={row.key}
            className={`flex items-start justify-between gap-3 border-t border-slate-800 py-3.5 first:border-t-0 ${
              gpSubtotal ? 'rounded-lg bg-slate-900/70 -mx-1.5 px-1.5' : ''
            }`}
          >
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-slate-300">{row.label}</p>
              {row.subLine ? (
                <p className="pt-0.5 text-xs font-semibold text-slate-500">{row.subLine}</p>
              ) : null}
            </div>
            <div className="shrink-0 text-right">
              <p className={`text-xl font-black tracking-tight tabular-nums ${valueClass(row)}`}>
                {formatRowValue(row, unit)}
              </p>
            </div>
          </div>
        );
      })}

      <div className="mt-3 flex flex-col sm:grid sm:grid-cols-3 sm:gap-x-4">
        {balanceItems.map((item) => {
          if (item.key === 'inventory' && inventoryByItem) {
            return (
              <Fragment key={item.key}>
                <div className="sm:col-span-3">
                  <AdminStatsInventoryBreakdownTile
                    label={item.label}
                    caption={item.caption}
                    valueLabel={formatStatsMoney(item.usd)}
                    open={inventoryOpen}
                    onToggle={() => setInventoryOpen((v) => !v)}
                    panelId={inventoryPanelId}
                  />
                  {inventoryOpen ? (
                    <AdminStatsItemBreakdownPanel
                      panelId={inventoryPanelId}
                      breakdown={inventoryByItem}
                      unit={unit}
                      netSalesUsd={netSalesUsd}
                      detailMode="inventory"
                      emptyMessage="No stock on hand."
                      plain
                      className="border-l-2 border-slate-700/60 pl-3"
                    />
                  ) : null}
                </div>
              </Fragment>
            );
          }
          return (
            <div
              key={item.key}
              className="flex items-start justify-between gap-3 border-t border-slate-800 py-3.5 first:border-t-0 sm:block sm:border-t sm:py-3"
            >
              <div className="min-w-0">
                <p className="text-[13px] font-bold text-slate-300">{item.label}</p>
                <p className="pt-0.5 text-xs font-semibold text-slate-500">{item.caption}</p>
              </div>
              <p className="shrink-0 text-right text-lg font-black tabular-nums text-slate-50 sm:text-left">
                {formatStatsMoney(item.usd)}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
