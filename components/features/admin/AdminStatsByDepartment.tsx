'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { DepartmentStatsModal } from '@/components/features/admin/DepartmentStatsModal';
import type { DepartmentProfitability } from '@/lib/domains/stats/adminStatsProfitability';
import { STATS_REPORT_DEPARTMENT_NOTE } from '@/lib/domains/stats/adminStatsReportExport';
import {
  STORE_TOTAL_DEPARTMENT_ID,
  departmentListHeadline,
  departmentListSubtitle,
  departmentModalModel,
  storeTotalProfitability,
} from '@/lib/domains/stats/adminStatsDepartmentList';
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

export function AdminStatsByDepartment({
  rows,
  storeSales,
  pending,
  unit,
  onUnitChange,
  departmentSalesAvailable = true,
  periodLabel,
  defaultOpen = false,
}: {
  rows: DepartmentProfitability[] | null;
  storeSales: number;
  pending: boolean;
  unit: StatsUnit;
  onUnitChange: (unit: StatsUnit) => void;
  departmentSalesAvailable?: boolean;
  periodLabel: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const storeTotal = rows ? storeTotalProfitability(rows, storeSales) : null;
  const listRows = rows ?? [];
  const selectedRow =
    selectedId == null
      ? null
      : selectedId === STORE_TOTAL_DEPARTMENT_ID
        ? storeTotal
        : listRows.find((row) => row.id === selectedId) ?? null;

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
            <ul role="list" className="divide-y divide-slate-800">
              {listRows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-slate-800/50"
                    onClick={() => setSelectedId(row.id)}
                  >
                    <div className="min-w-0">
                      <p className="text-base font-black text-slate-50">{row.label}</p>
                      <p className="text-sm font-semibold text-slate-400">
                        {departmentListSubtitle(row, unit, departmentSalesAvailable)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">After waste</p>
                        <p
                          className={cn(
                            'text-lg font-black tabular-nums',
                            row.afterWasteProfit < 0 ? 'text-rose-300' : 'text-slate-50'
                          )}
                        >
                          {departmentListHeadline(row, unit, departmentSalesAvailable)}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 text-slate-500" aria-hidden />
                    </div>
                  </button>
                </li>
              ))}
              {storeTotal ? (
                <li className="border-t border-slate-700 bg-slate-950/40">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-slate-800/50"
                    onClick={() => setSelectedId(STORE_TOTAL_DEPARTMENT_ID)}
                  >
                    <div className="min-w-0">
                      <p className="text-base font-black text-slate-50">{storeTotal.label}</p>
                      <p className="text-sm font-semibold text-slate-400">
                        {departmentListSubtitle(storeTotal, unit, departmentSalesAvailable)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">After waste</p>
                        <p
                          className={cn(
                            'text-lg font-black tabular-nums',
                            storeTotal.afterWasteProfit < 0 ? 'text-rose-300' : 'text-slate-50'
                          )}
                        >
                          {departmentListHeadline(storeTotal, unit, departmentSalesAvailable)}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 text-slate-500" aria-hidden />
                    </div>
                  </button>
                </li>
              ) : null}
            </ul>
          )}
          <p className="pt-3 text-xs font-semibold text-slate-400">{STATS_REPORT_DEPARTMENT_NOTE}</p>
          <p className="pt-3 text-xs font-semibold text-slate-500">
            Discard and scrap at cost. Scrap buckets have no department of their own and are counted in Kitchen. In %
            mode Sales is the share of store sales; other percentages are of that department&apos;s sales.
          </p>
        </div>
      ) : null}
      {selectedRow && !pending ? (
        <DepartmentStatsModal
          model={departmentModalModel({
            row: selectedRow,
            periodLabel,
            salesAvailable: departmentSalesAvailable,
          })}
          onClose={() => setSelectedId(null)}
        />
      ) : null}
    </section>
  );
}