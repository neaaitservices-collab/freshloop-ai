'use client';

import React, { useMemo, useState } from 'react';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import {
  countReportFilterCounts,
  filterCountReviewLines,
  type CountReportFilter,
  type CountReportSummary,
} from '@/lib/domains/inventory/countSessions/countReportSummary';
import { formatCurrency, formatUnits } from '@/lib/domains/receiving/yieldPricing';

function formatSignedUnits(value: number | null): string {
  if (value == null) return '—';
  if (value > 0) return `+${formatUnits(value)}`;
  return formatUnits(value);
}

function formatSignedCurrency(value: number | null): string {
  if (value == null) return '—';
  if (value > 0) return `+${formatCurrency(value)}`;
  return formatCurrency(value);
}

const FILTERS: { key: CountReportFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'variances', label: 'Variances' },
  { key: 'recount', label: 'Recount' },
  { key: 'matched', label: 'Matched' },
];

function lineLocationLabel(line: CountReviewLine, scopeLocation: string | null): string {
  return scopeLocation == null ? 'All locations' : locationLabel(line.location);
}

function LineCard({ line, scopeLocation }: { line: CountReviewLine; scopeLocation: string | null }) {
  const deltaClass =
    line.varianceDollars != null && line.varianceDollars > 0
      ? 'border-emerald-500/40 text-emerald-200'
      : line.varianceDollars != null && line.varianceDollars < 0
        ? 'border-rose-500/40 text-rose-200'
        : 'border-slate-600 text-slate-300';

  return (
    <article className="rounded-xl border border-slate-800 bg-slate-950/50 p-3 print:border-slate-400 print:bg-white">
      <p className="break-words text-sm font-bold text-white print:text-black">{line.productName}</p>
      <p className="mt-0.5 text-xs text-slate-400 print:text-slate-700">
        {lineLocationLabel(line, scopeLocation)} · {line.unit}
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500">On hand</p>
          <p className="font-mono text-sm tabular-nums text-slate-200 print:text-black">
            {line.expectedQtyAtCount == null ? '—' : formatUnits(line.expectedQtyAtCount)}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500">Counted</p>
          <p className="font-mono text-sm tabular-nums text-slate-100 print:text-black">
            {formatUnits(line.countedQty)}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500">Δ units</p>
          <p className="font-mono text-sm tabular-nums text-slate-100 print:text-black">
            {formatSignedUnits(line.varianceUnits)}
          </p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`rounded-full border px-2 py-0.5 font-mono text-xs tabular-nums ${deltaClass} print:text-black`}>
          {formatSignedCurrency(line.varianceDollars)}
        </span>
        {line.needsRecount ? (
          <span className="rounded-full border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200 print:text-amber-900">
            Needs recount
          </span>
        ) : null}
      </div>
      {line.reasonCode || line.reasonNote ? (
        <p className="mt-2 text-xs text-slate-400 print:text-slate-700">
          {[line.reasonCode, line.reasonNote].filter(Boolean).join(' — ')}
        </p>
      ) : null}
    </article>
  );
}

function LinesTable({
  lines,
  summary,
  scopeLocation,
}: {
  lines: CountReviewLine[];
  summary: CountReportSummary;
  scopeLocation: string | null;
}) {
  return (
    <table className="w-full text-left text-xs print:text-black">
      <thead className="sticky top-0 bg-slate-950 print:bg-white">
        <tr className="border-b border-slate-800 text-slate-500 print:border-slate-400">
          <th className="px-3 py-2 font-bold uppercase tracking-wide">Item</th>
          <th className="px-3 py-2 font-bold uppercase tracking-wide">Location</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">On hand</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">Counted</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">Δ units</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">Δ $</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">Unit cost</th>
          <th className="px-3 py-2 font-bold uppercase tracking-wide">Reason</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-800 print:divide-slate-300">
        {lines.map((line) => (
          <tr key={line.id}>
            <td className="px-3 py-2 font-semibold text-white print:text-black">
              <span className="break-words">{line.productName}</span>
              {line.needsRecount ? (
                <span className="ml-2 rounded-full border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                  Needs recount
                </span>
              ) : null}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-slate-300 print:text-black">
              {lineLocationLabel(line, scopeLocation)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-300 print:text-black">
              {line.expectedQtyAtCount == null ? '—' : formatUnits(line.expectedQtyAtCount)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200 print:text-black">
              {formatUnits(line.countedQty)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200 print:text-black">
              {formatSignedUnits(line.varianceUnits)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200 print:text-black">
              {formatSignedCurrency(line.varianceDollars)}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-400 print:text-black">
              {formatCurrency(line.unitCostAtCount)}
            </td>
            <td className="px-3 py-2 text-slate-400 print:text-black">
              {[line.reasonCode, line.reasonNote].filter(Boolean).join(' — ') || '—'}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t border-slate-700 font-semibold text-slate-200 print:border-slate-400 print:text-black">
          <td className="px-3 py-2" colSpan={2}>
            Totals (comparable lines)
          </td>
          <td className="px-3 py-2 text-right font-mono tabular-nums">{formatCurrency(summary.onHandValue)}</td>
          <td className="px-3 py-2 text-right font-mono tabular-nums">{formatCurrency(summary.countedValue)}</td>
          <td className="px-3 py-2" />
          <td className="px-3 py-2 text-right font-mono tabular-nums">
            {summary.netDollars > 0 ? `+${formatCurrency(summary.netDollars)}` : formatCurrency(summary.netDollars)}
          </td>
          <td className="px-3 py-2" colSpan={2} />
        </tr>
      </tfoot>
    </table>
  );
}

export function CountReportLines({
  lines,
  summary,
  scopeLocation,
}: {
  lines: CountReviewLine[];
  summary: CountReportSummary;
  scopeLocation: string | null;
}) {
  const [filter, setFilter] = useState<CountReportFilter>('all');
  const counts = useMemo(() => countReportFilterCounts(lines), [lines]);
  const filtered = useMemo(() => filterCountReviewLines(lines, filter), [lines, filter]);

  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setFilter(item.key)}
            className={`min-h-11 rounded-full border px-3 py-1 text-xs font-bold ${
              filter === item.key
                ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-100'
                : 'border-slate-700 text-slate-300'
            }`}
          >
            {item.label} ({counts[item.key]})
          </button>
        ))}
      </div>

      <div className="hidden print:block">
        <LinesTable lines={lines} summary={summary} scopeLocation={scopeLocation} />
      </div>

      <div className="print:hidden">
        {filtered.length === 0 ? (
          <p className="text-sm text-slate-400">No lines in this filter.</p>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {filtered.map((line) => (
                <LineCard key={line.id} line={line} scopeLocation={scopeLocation} />
              ))}
            </div>
            <div className="hidden md:block">
              <LinesTable lines={filtered} summary={summary} scopeLocation={scopeLocation} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}