'use client';

import type { CountReportSummary } from '@/lib/domains/inventory/countSessions/countReportSummary';
import { formatCurrency } from '@/lib/domains/receiving/yieldPricing';

export function CountReportKpiStrip({ summary }: { summary: CountReportSummary }) {
  const netClass =
    summary.netDollars > 0
      ? 'text-emerald-300 print:text-emerald-800'
      : summary.netDollars < 0
        ? 'text-rose-300 print:text-rose-800'
        : 'text-slate-200 print:text-black';

  const lossDisplay = formatCurrency(Math.abs(summary.lossDollars));

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 print:gap-2">
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 print:border-slate-400 print:bg-white print:text-black">
          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 print:text-slate-700">Loss $</p>
          <p className="mt-1 font-mono text-lg tabular-nums text-rose-300 print:text-rose-800">{lossDisplay}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 print:border-slate-400 print:bg-white print:text-black">
          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 print:text-slate-700">Gain $</p>
          <p className="mt-1 font-mono text-lg tabular-nums text-emerald-300 print:text-emerald-800">
            {formatCurrency(summary.gainDollars)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 print:border-slate-400 print:bg-white print:text-black">
          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 print:text-slate-700">
            Net variance $
          </p>
          <p className={`mt-1 font-mono text-lg tabular-nums ${netClass}`}>
            {summary.netDollars > 0 ? `+${formatCurrency(summary.netDollars)}` : formatCurrency(summary.netDollars)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 print:border-slate-400 print:bg-white print:text-black">
          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 print:text-slate-700">
            Counted vs on hand
          </p>
          <p className="mt-1 font-mono text-sm tabular-nums text-slate-100 print:text-black">
            {formatCurrency(summary.countedValue)} vs {formatCurrency(summary.onHandValue)}
          </p>
        </div>
      </div>
      <p className="text-[11px] text-slate-500 print:text-slate-700">
        {summary.lineCount} lines · {summary.recountCount} recount · {summary.pendingCreditCount} pending credit (not
        in $)
      </p>
    </div>
  );
}