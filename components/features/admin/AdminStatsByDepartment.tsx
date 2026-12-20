'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { DepartmentProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';
import { cn } from '@/lib/utils/cn';

export type StatsUnit = 'usd' | 'pct';

export function StatsUnitToggle({
  unit,
  onChange,
}: {
  unit: StatsUnit;
  onChange: (unit: StatsUnit) => void;
}) {
  return (
    <div className="flex rounded-xl border border-slate-700 bg-slate-950/60 p-0.5" role="group" aria-label="Display unit">
      {(
        [
          { id: 'usd' as const, label: '$' },
          { id: 'pct' as const, label: '%' },
        ] as const
      ).map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={unit === item.id}
          className={cn(
            'min-h-11 min-w-11 rounded-lg px-3 text-sm font-bold',
            unit === item.id ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
          )}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function cellValue(unit: StatsUnit, usd: number | null, pct: number | null): string {
  return unit === 'usd' ? formatStatsMoney(usd) : formatStatsPct(pct);
}

function wasteSubPct(sales: number, cost: number): number | null {
  return sales > 0 ? (cost / sales) * 100 : null;
}

export function AdminStatsByDepartment({
  rows,
  storeSales,
  pending,
  unit,
  onUnitChange,
  departmentSalesAvailable = true,
}: {
  rows: DepartmentProfitability[] | null;
  storeSales: number;
  pending: boolean;
  unit: StatsUnit;
  onUnitChange: (unit: StatsUnit) => void;
  departmentSalesAvailable?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <section className="rounded-2xl border border-slate-800/90 bg-slate-900/80">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-h-11 flex-1 items-center gap-2 text-left"
        >
          {open ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
          )}
          <span className="text-base font-black text-slate-50">Stats by department</span>
        </button>
        {open ? <StatsUnitToggle unit={unit} onChange={onUnitChange} /> : null}
      </div>
      {open ? (
        <div className="border-t border-slate-800 px-4 pb-4 pt-3">
          {pending || rows == null ? (
            <div className="h-24 animate-pulse rounded-lg bg-slate-800" aria-hidden />
          ) : rows.length === 0 ? (
            <p className="text-sm text-slate-400">No department activity in this range.</p>
          ) : (
            <DepartmentTable
              rows={rows}
              storeSales={storeSales}
              unit={unit}
              departmentSalesAvailable={departmentSalesAvailable}
            />
          )}
          <p className="pt-3 text-xs font-semibold text-slate-500">
            Discard and scrap at cost. Scrap buckets have no department of their own and are counted in Kitchen.
          </p>
        </div>
      ) : null}
    </section>
  );
}

function salesCell(
  unit: StatsUnit,
  usd: number,
  pct: number | null,
  departmentSalesAvailable: boolean
): string {
  if (!departmentSalesAvailable && (usd === 0 || pct == null)) return '—';
  return cellValue(unit, usd, pct);
}

function DepartmentTable({
  rows,
  storeSales,
  unit,
  departmentSalesAvailable,
}: {
  rows: DepartmentProfitability[];
  storeSales: number;
  unit: StatsUnit;
  departmentSalesAvailable: boolean;
}) {
  const totals = rows.reduce(
    (acc, row) => {
      acc.sales += row.sales;
      acc.grossProfit += row.grossProfit;
      acc.wasteCost += row.wasteCost;
      acc.afterWasteProfit += row.afterWasteProfit;
      return acc;
    },
    { sales: 0, grossProfit: 0, wasteCost: 0, afterWasteProfit: 0 }
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[28rem] text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wider text-slate-500">
            <th className="py-2 pr-3 font-bold">Dept</th>
            <th className="py-2 pr-3 font-bold text-right">Sales</th>
            <th className="py-2 pr-3 font-bold text-right">Margin</th>
            <th className="py-2 pr-3 font-bold text-right">Waste</th>
            <th className="py-2 font-bold text-right">After waste</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-slate-800">
              <td className="py-3 pr-3 font-semibold text-slate-100">{row.label}</td>
              <td className="py-3 pr-3 text-right font-mono font-bold tabular-nums text-slate-100">
                {salesCell(unit, row.sales, row.salesSharePct, departmentSalesAvailable)}
              </td>
              <td className="py-3 pr-3 text-right font-mono font-bold tabular-nums text-slate-100">
                {departmentSalesAvailable ? cellValue(unit, row.grossProfit, row.marginPct) : '—'}
              </td>
              <td className="py-3 pr-3 text-right font-mono font-bold tabular-nums text-slate-100">
                {cellValue(unit, row.wasteCost, row.wastePct)}
                <p className="pt-0.5 text-[11px] font-semibold text-slate-500">
                  Discard {cellValue(unit, row.discardCost, wasteSubPct(row.sales, row.discardCost))} · Scrap{' '}
                  {cellValue(unit, row.scrapCost, wasteSubPct(row.sales, row.scrapCost))}
                </p>
              </td>
              <td className="py-3 text-right font-mono font-bold tabular-nums text-slate-100">
                {cellValue(unit, row.afterWasteProfit, row.afterWasteMarginPct)}
              </td>
            </tr>
          ))}
          <tr className="border-t border-slate-700 font-bold text-slate-50">
            <td className="py-3 pr-3">Store total</td>
            <td className="py-3 pr-3 text-right font-mono tabular-nums">
              {cellValue(unit, totals.sales, storeSales > 0 ? 100 : null)}
            </td>
            <td className="py-3 pr-3 text-right font-mono tabular-nums">
              {cellValue(
                unit,
                totals.grossProfit,
                totals.sales > 0 ? (totals.grossProfit / totals.sales) * 100 : null
              )}
            </td>
            <td className="py-3 pr-3 text-right font-mono tabular-nums">
              {cellValue(
                unit,
                totals.wasteCost,
                totals.sales > 0 ? (totals.wasteCost / totals.sales) * 100 : null
              )}
            </td>
            <td className="py-3 text-right font-mono tabular-nums">
              {cellValue(
                unit,
                totals.afterWasteProfit,
                totals.sales > 0 ? (totals.afterWasteProfit / totals.sales) * 100 : null
              )}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}