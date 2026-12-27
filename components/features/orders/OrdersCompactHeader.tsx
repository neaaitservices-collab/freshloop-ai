'use client';

import { useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

export function OrdersCompactHeader({
  forecastLabel,
  summary,
  loading,
  forecastControls,
  orderingSettingsPanel,
  orderingSettingsOpen,
  onOrderingSettingsToggle,
}: {
  forecastLabel: string;
  summary: { belowPar: number; totalLabel: string; suppliers: number };
  loading: boolean;
  forecastControls: ReactNode;
  orderingSettingsPanel?: ReactNode;
  orderingSettingsOpen?: boolean;
  onOrderingSettingsToggle?: () => void;
}) {
  const [forecastOpen, setForecastOpen] = useState(false);
  const supplierWord = summary.suppliers === 1 ? 'supplier' : 'suppliers';

  return (
    <header className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300">Orders</p>
          <h1 className="mt-0.5 text-2xl font-black tracking-tight text-white">What to buy</h1>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-200"
            aria-expanded={forecastOpen}
            onClick={() => setForecastOpen((open) => !open)}
          >
            <span className="font-mono">{forecastLabel}</span>
            <ChevronDown className={cn('h-3.5 w-3.5 transition', forecastOpen && 'rotate-180')} aria-hidden />
          </button>
          {orderingSettingsPanel && onOrderingSettingsToggle ? (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-3 text-[11px] font-bold text-slate-300"
              aria-expanded={orderingSettingsOpen === true}
              onClick={onOrderingSettingsToggle}
            >
              Ordering settings
              <ChevronDown
                className={cn('h-3.5 w-3.5 transition', orderingSettingsOpen && 'rotate-180')}
                aria-hidden
              />
            </button>
          ) : null}
        </div>
      </div>
      {forecastOpen ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">{forecastControls}</div>
      ) : null}
      {orderingSettingsOpen && orderingSettingsPanel ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">{orderingSettingsPanel}</div>
      ) : null}
      <div className="flex items-center gap-2 rounded-xl border border-amber-800/40 bg-amber-950/20 px-3 py-2 text-sm">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden />
        {loading ? (
          <p className="font-semibold text-slate-200">Reading the ledger…</p>
        ) : (
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-slate-100">
            <span className="font-semibold">{summary.belowPar} below par</span>
            <span className="font-mono font-bold tabular-nums text-amber-300">{summary.totalLabel}</span>
            <span className="text-slate-400">
              {summary.suppliers} {supplierWord}
            </span>
          </p>
        )}
      </div>
    </header>
  );
}
