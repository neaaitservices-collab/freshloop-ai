'use client';

import { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { StatsUnit } from '@/components/features/admin/AdminStatsByDepartment';
import { formatStatsMoney, formatStatsPct } from '@/lib/domains/stats/adminStatsProfitability';
import {
  formatNetSalesUnits,
  type NetSalesBreakdown,
} from '@/lib/domains/stats/netSalesBreakdown';

const ITEMS_INITIAL = 10;

export function AdminStatsNetSalesBreakdown({
  label,
  subLine,
  valueLabel,
  valueClassName,
  netSalesUsd,
  breakdown,
  unit,
}: {
  label: string;
  subLine?: string;
  valueLabel: string;
  valueClassName: string;
  netSalesUsd: number | null;
  breakdown: NetSalesBreakdown;
  unit: StatsUnit;
}) {
  const [open, setOpen] = useState(false);
  const [expandedDepts, setExpandedDepts] = useState<Record<string, boolean>>({});
  const panelId = useId();

  const empty =
    breakdown.departments.length === 0 || netSalesUsd == null || netSalesUsd === 0;

  const toggleDeptExpanded = (deptId: string) => {
    setExpandedDepts((prev) => ({ ...prev, [deptId]: !prev[deptId] }));
  };

  return (
    <div className="flex flex-col border-t border-slate-800 py-3.5 first:border-t-0">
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
        <p className={`shrink-0 text-right text-xl font-black tracking-tight tabular-nums ${valueClassName}`}>
          {valueLabel}
        </p>
      </div>

      {open ? (
        <div id={panelId} className="mt-1 mb-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2">
          {empty ? (
            <p className="py-2 text-sm text-slate-400">No item sales recorded in this period.</p>
          ) : (
            breakdown.departments.map((dept) => {
              const showAll = expandedDepts[dept.id] ?? false;
              const visibleItems = showAll ? dept.items : dept.items.slice(0, ITEMS_INITIAL);
              const hiddenCount = dept.items.length - ITEMS_INITIAL;
              const deptPctShare =
                breakdown.totalSales > 0 ? (dept.sales / breakdown.totalSales) * 100 : null;

              return (
                <div key={dept.id} className="border-t border-slate-800 py-2 first:border-t-0 first:pt-0">
                  <div className="flex min-h-11 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-50">{dept.label}</p>
                      <p className="text-xs font-semibold text-slate-500">
                        {dept.items.length} item{dept.items.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-black tabular-nums text-slate-50">
                        {formatStatsMoney(dept.sales)}
                      </p>
                      {unit === 'pct' ? (
                        <p className="text-xs font-semibold text-slate-500">
                          {formatStatsPct(deptPctShare)} of net sales
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <ul role="list" className="divide-y divide-slate-800">
                    {visibleItems.map((item) => {
                      const itemPctShare =
                        breakdown.totalSales > 0 ? (item.sales / breakdown.totalSales) * 100 : null;
                      return (
                        <li
                          key={item.productId}
                          className="flex min-h-11 items-start justify-between gap-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="min-w-0 truncate text-sm font-semibold text-slate-200">
                              {item.name}
                            </p>
                            <p className="text-xs font-semibold text-slate-500">
                              {formatNetSalesUnits(item.units, item.unitType)} sold
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-sm font-bold tabular-nums text-slate-100">
                              {formatStatsMoney(item.sales)}
                            </p>
                            {unit === 'pct' ? (
                              <p className="text-xs font-semibold text-slate-500">
                                {formatStatsPct(itemPctShare)} of net sales
                              </p>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {hiddenCount > 0 ? (
                    <button
                      type="button"
                      className="min-h-11 text-xs font-bold text-slate-400 hover:text-slate-200"
                      onClick={() => toggleDeptExpanded(dept.id)}
                    >
                      {showAll ? 'Show less' : `Show ${hiddenCount} more`}
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}