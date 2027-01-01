'use client';

import React, { useMemo, useState } from 'react';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountDepartmentReport } from '@/lib/domains/inventory/countSessions/countReportByDepartment';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import {
  countReportFilterCounts,
  filterCountReviewLines,
  type CountReportFilter,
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

function onHandLabel(line: CountReviewLine): string {
  if (line.pendingVendorCredit) return 'pending credit';
  if (line.expectedQtyAtCount == null) return 'no expected qty';
  return formatUnits(line.expectedQtyAtCount);
}

function LineCard({
  line,
  scopeLocation,
  hideLocation,
}: {
  line: CountReviewLine;
  scopeLocation: string | null;
  hideLocation: boolean;
}) {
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
        {hideLocation ? line.unit : `${lineLocationLabel(line, scopeLocation)} · ${line.unit}`}
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500">On hand</p>
          <p className="font-mono text-sm tabular-nums text-slate-200 print:text-black">{onHandLabel(line)}</p>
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
  scopeLocation,
  hideLocation,
  departmentReport,
  grouped,
  filterActive,
}: {
  lines: CountReviewLine[];
  scopeLocation: string | null;
  hideLocation: boolean;
  departmentReport: CountDepartmentReport;
  grouped: boolean;
  filterActive: boolean;
}) {
  const visibleIds = useMemo(() => new Set(lines.map((line) => line.id)), [lines]);
  const colSpan = hideLocation ? 6 : 7;

  const renderLine = (line: CountReviewLine) => (
    <tr key={line.id} className="break-inside-avoid">
      <td className="px-3 py-2 font-semibold text-white print:px-1.5 print:py-1 print:text-[10px] print:text-black">
        <span className="break-words">{line.productName}</span>
        {line.needsRecount ? (
          <span className="ml-2 rounded-full border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
            Needs recount
          </span>
        ) : null}
      </td>
      {hideLocation ? null : (
        <td className="whitespace-nowrap px-3 py-2 text-slate-300 print:px-1.5 print:py-1 print:text-[10px] print:text-black">
          {lineLocationLabel(line, scopeLocation)}
        </td>
      )}
      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-300 print:px-1.5 print:py-1 print:text-[10px] print:text-black">
        {onHandLabel(line)}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-[10px] print:text-black">
        {formatUnits(line.countedQty)}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-[10px] print:text-black">
        {formatSignedUnits(line.varianceUnits)}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200 print:px-1.5 print:py-1 print:text-[10px] print:text-black">
        {formatSignedCurrency(line.varianceDollars)}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-400 print:hidden">
        ${line.unitCostAtCount.toFixed(4)}
      </td>
      <td className="px-3 py-2 text-slate-400 print:px-1.5 print:py-1 print:text-[10px] print:text-black">
        {[line.reasonCode, line.reasonNote].filter(Boolean).join(' — ') || '—'}
      </td>
    </tr>
  );

  return (
    <table className="w-full text-left text-xs print:text-[10px] print:text-black">
      <thead className="sticky top-0 bg-slate-950 print:bg-white">
        <tr className="border-b border-slate-800 text-slate-500 print:border-slate-400">
          <th className="px-3 py-2 font-bold uppercase tracking-wide print:px-1.5 print:py-1">Item</th>
          {hideLocation ? null : (
            <th className="px-3 py-2 font-bold uppercase tracking-wide print:px-1.5 print:py-1">Location</th>
          )}
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">On hand</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Counted</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Δ units</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide print:px-1.5 print:py-1">Δ $</th>
          <th className="px-3 py-2 text-right font-bold uppercase tracking-wide print:hidden">Unit cost</th>
          <th className="px-3 py-2 font-bold uppercase tracking-wide print:px-1.5 print:py-1">Reason</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-800 print:divide-slate-300">
        {grouped
          ? departmentReport.groups.flatMap((group) => {
              const visible = group.lines.filter((line) => visibleIds.has(line.id));
              if (visible.length === 0) return [];
              return [
                <tr key={`${group.departmentCode}-header`} className="break-after-avoid break-inside-avoid">
                  <td
                    colSpan={colSpan + 1}
                    className="bg-slate-900/70 px-3 py-2 text-xs font-bold uppercase tracking-wide text-slate-200 print:bg-white print:px-1.5 print:py-1 print:text-[10px] print:text-black"
                  >
                    {group.departmentName}
                  </td>
                </tr>,
                ...visible.map((line) => renderLine(line)),
                <tr key={`${group.departmentCode}-subtotal`} className="break-inside-avoid font-semibold text-slate-200 print:text-black">
                  <td
                    colSpan={hideLocation ? 1 : 2}
                    className="px-3 py-2 print:px-1.5 print:py-1 print:text-[10px]"
                  >
                    {group.departmentName} subtotal · {group.lineCount} items
                    {filterActive ? ' · Subtotals cover all lines (unfiltered).' : ''}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1 print:text-[10px]">
                    {formatCurrency(group.onHandValue)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1 print:text-[10px]">
                    {formatCurrency(group.countedValue)}
                  </td>
                  <td className="px-3 py-2 print:px-1.5 print:py-1" />
                  <td className="px-3 py-2 text-right font-mono tabular-nums print:px-1.5 print:py-1 print:text-[10px]">
                    {group.netDollars > 0 ? `+${formatCurrency(group.netDollars)}` : formatCurrency(group.netDollars)}
                  </td>
                  <td className="px-3 py-2 print:hidden" />
                  <td className="px-3 py-2 print:px-1.5 print:py-1" />
                </tr>,
              ];
            })
          : lines.map((line) => renderLine(line))}
      </tbody>
    </table>
  );
}

export function CountReportLines({
  lines,
  scopeLocation,
  departmentReport,
}: {
  lines: CountReviewLine[];
  scopeLocation: string | null;
  departmentReport: CountDepartmentReport;
}) {
  const [filter, setFilter] = useState<CountReportFilter>('all');
  const counts = useMemo(() => countReportFilterCounts(lines), [lines]);
  const filtered = useMemo(() => filterCountReviewLines(lines, filter), [lines, filter]);
  const hideLocation = scopeLocation == null;
  const grouped = departmentReport.groups.length >= 2;
  const filterActive = filter !== 'all';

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

      <div className="hidden overflow-x-auto print:block print:overflow-visible">
        <LinesTable
          lines={lines}
          scopeLocation={scopeLocation}
          hideLocation={hideLocation}
          departmentReport={departmentReport}
          grouped={grouped}
          filterActive={false}
        />
      </div>

      <div className="print:hidden">
        {filtered.length === 0 ? (
          <p className="text-sm text-slate-400">No lines in this filter.</p>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {grouped
                ? departmentReport.groups.map((group) => {
                    const visible = group.lines.filter((line) =>
                      filtered.some((row) => row.id === line.id)
                    );
                    if (visible.length === 0) return null;
                    return (
                      <div key={group.departmentCode} className="space-y-2">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-300">
                          {group.departmentName}
                        </p>
                        {visible.map((line) => (
                          <LineCard
                            key={line.id}
                            line={line}
                            scopeLocation={scopeLocation}
                            hideLocation={hideLocation}
                          />
                        ))}
                        <p className="text-[11px] text-slate-500">
                          {group.departmentName} subtotal · {group.lineCount} items · On hand{' '}
                          {formatCurrency(group.onHandValue)} · Counted {formatCurrency(group.countedValue)} · Net{' '}
                          {group.netDollars > 0
                            ? `+${formatCurrency(group.netDollars)}`
                            : formatCurrency(group.netDollars)}
                          {filterActive ? ' · Subtotals cover all lines (unfiltered).' : ''}
                        </p>
                      </div>
                    );
                  })
                : filtered.map((line) => (
                    <LineCard
                      key={line.id}
                      line={line}
                      scopeLocation={scopeLocation}
                      hideLocation={hideLocation}
                    />
                  ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <LinesTable
                lines={filtered}
                scopeLocation={scopeLocation}
                hideLocation={hideLocation}
                departmentReport={departmentReport}
                grouped={grouped}
                filterActive={filterActive}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
