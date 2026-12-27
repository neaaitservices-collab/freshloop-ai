'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { OrderBreakdown } from '@/lib/domains/inventory/orderSuggestion';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils/cn';

export type OrdersCardRow = {
  id: string;
  name: string;
  onHandLine: string;
  costLabel: string;
  quantityLabel: string;
  canDecrease: boolean;
  canIncrease: boolean;
  saving: boolean;
  approveLabel: string;
  approveDisabled: boolean;
  supplierControl: ReactNode;
  readOnlyQuantity?: boolean;
  quantitySubLabel?: string | null;
  parSummaryLine?: string | null;
  breakdown?: OrderBreakdown | null;
};

function OrderCardLine({
  row,
  onDecrease,
  onIncrease,
}: {
  row: OrdersCardRow;
  onDecrease: (id: string) => void;
  onIncrease: (id: string) => void;
}) {
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const breakdown = row.breakdown;

  return (
    <li className="px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 flex-1 truncate text-sm font-bold text-slate-100">{row.name}</p>
        {row.supplierControl}
      </div>
      <p className="text-xs text-slate-400">{row.onHandLine}</p>
      {row.parSummaryLine ? (
        <p className="mt-0.5 text-[11px] text-slate-500">{row.parSummaryLine}</p>
      ) : null}
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="font-mono text-sm font-bold tabular-nums text-amber-300">{row.costLabel}</p>
        {row.readOnlyQuantity ? (
          <span className="min-w-[3.25rem] text-center font-mono text-sm tabular-nums text-slate-100">
            {row.quantityLabel} cs
          </span>
        ) : (
          <div className="flex flex-col items-end gap-0.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-700 text-lg text-slate-100 disabled:opacity-40"
                aria-label={`Decrease case quantity for ${row.name}`}
                disabled={!row.canDecrease || row.saving}
                onClick={() => onDecrease(row.id)}
              >
                −
              </button>
              <span className="min-w-[3.25rem] text-center font-mono text-sm tabular-nums text-slate-100">
                {row.quantityLabel} cs
              </span>
              <button
                type="button"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-700 text-lg text-slate-100 disabled:opacity-40"
                aria-label={`Increase case quantity for ${row.name}`}
                disabled={!row.canIncrease || row.saving}
                onClick={() => onIncrease(row.id)}
              >
                +
              </button>
            </div>
            {row.quantitySubLabel ? (
              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                {row.quantitySubLabel}
              </span>
            ) : null}
          </div>
        )}
      </div>
      {breakdown ? (
        <div className="mt-1">
          <button
            type="button"
            className="text-[11px] font-bold text-slate-400"
            onClick={() => setBreakdownOpen((open) => !open)}
          >
            {breakdownOpen ? 'Hide breakdown ▴' : 'Breakdown ▾'}
          </button>
          {breakdownOpen ? (
            <ul className="mt-1 space-y-0.5 text-[11px] text-slate-500">
              <li>Demand/day: {breakdown.demandPerDay.toFixed(2)}</li>
              <li>Coverage: {breakdown.coverageDays}d</li>
              <li>Needed units: {breakdown.neededUnits.toFixed(1)}</li>
              <li>
                Usable: floor {breakdown.usableFloorUnits.toFixed(1)} + back room{' '}
                {breakdown.usableStorageUnits.toFixed(1)}
              </li>
              <li>
                Incoming PO:{' '}
                {breakdown.hasUnparsedOpenPo
                  ? 'open PO (qty unknown)'
                  : `${breakdown.incomingPoCases} cs`}
              </li>
              {breakdown.expiredExcludedUnits > 0 ? (
                <li>Expired excluded: {breakdown.expiredExcludedUnits.toFixed(1)}</li>
              ) : null}
              {breakdown.perishableCapped ? (
                <li>
                  Perishable cap: {breakdown.perishableCapCases ?? 0} cs
                </li>
              ) : null}
              <li>Suggested: {breakdown.suggestedCases} cs</li>
            </ul>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function OrdersSupplierCard({
  supplier,
  meta,
  open,
  onToggle,
  onReview,
  reviewDisabled,
  onPdf,
  pdfDisabled,
  onShowHistory,
  history,
  reviewing,
  onApproveGroup,
  approveGroupDisabled,
  rows,
  approvals,
  moreLabel,
  onShowMore,
  onDecrease,
  onIncrease,
  onApprove,
  issue,
  emailPanel,
}: {
  supplier: string;
  meta: string;
  open: boolean;
  onToggle: () => void;
  onReview: () => void;
  reviewDisabled: boolean;
  onPdf: () => void;
  pdfDisabled: boolean;
  onShowHistory: () => void;
  history: ReactNode;
  reviewing: boolean;
  onApproveGroup: () => void;
  approveGroupDisabled: boolean;
  rows: readonly OrdersCardRow[];
  approvals: readonly Pick<OrdersCardRow, 'id' | 'name' | 'approveLabel' | 'approveDisabled'>[];
  moreLabel: string | null;
  onShowMore: () => void;
  onDecrease: (id: string) => void;
  onIncrease: (id: string) => void;
  onApprove: (id: string) => void;
  issue: string | null;
  emailPanel: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70">
      <div className="flex items-center gap-1 px-2 py-2">
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-1 text-left"
          aria-expanded={open}
          onClick={onToggle}
        >
          <ChevronDown
            className={cn('h-4 w-4 shrink-0 text-slate-400 transition', open && 'rotate-180')}
            aria-hidden
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-slate-100">{supplier}</span>
            <span className="block truncate font-mono text-[11px] text-slate-400">{meta}</span>
          </span>
        </button>
        {open ? (
          <button
            type="button"
            className="inline-flex min-h-11 shrink-0 items-center gap-0.5 px-2 text-xs font-bold text-emerald-300"
            onClick={onShowHistory}
          >
            PO history ›
          </button>
        ) : (
          <button
            type="button"
            className="inline-flex min-h-11 shrink-0 items-center px-2 text-xs font-bold text-slate-300"
            onClick={onToggle}
          >
            Review PO ›
          </button>
        )}
      </div>
      {open ? (
        <div className="border-t border-slate-800/80">
          <div className="flex items-center gap-2 px-3 py-3">
            <Button type="button" variant="success" className="min-w-0 flex-1 border-emerald-400 bg-emerald-500 text-xs text-emerald-950 hover:bg-emerald-400" disabled={reviewDisabled} onClick={onReview}>
              Review & send PO
            </Button>
            <Button type="button" variant="secondary" className="shrink-0 text-xs" disabled={pdfDisabled} onClick={onPdf} aria-label="Print order PDF">
              PDF
            </Button>
          </div>
          {issue ? (
            <p role="alert" className="px-3 pb-2 text-sm text-rose-200">
              {issue}
            </p>
          ) : null}
          <ul className="divide-y divide-slate-800/80">
            {rows.map((row) => (
              <OrderCardLine key={row.id} row={row} onDecrease={onDecrease} onIncrease={onIncrease} />
            ))}
          </ul>
          {moreLabel ? (
            <button
              type="button"
              className="flex min-h-11 w-full items-center justify-center gap-1 border-t border-slate-800/80 text-xs font-bold text-slate-400"
              onClick={onShowMore}
            >
              {moreLabel}
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
          {history}
          {reviewing ? (
            <ReviewBlock
              approveGroupDisabled={approveGroupDisabled}
              onApproveGroup={onApproveGroup}
              approvals={approvals}
              onApprove={onApprove}
              emailPanel={emailPanel}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ReviewBlock({
  approveGroupDisabled,
  onApproveGroup,
  approvals,
  onApprove,
  emailPanel,
}: {
  approveGroupDisabled: boolean;
  onApproveGroup: () => void;
  approvals: readonly Pick<OrdersCardRow, 'id' | 'name' | 'approveLabel' | 'approveDisabled'>[];
  onApprove: (id: string) => void;
  emailPanel: ReactNode;
}) {
  return (
    <div className="space-y-2 border-t border-slate-800/80 px-3 py-3">
      <Button
        type="button"
        variant="secondary"
        className="w-full text-xs"
        disabled={approveGroupDisabled}
        onClick={onApproveGroup}
      >
        Approve group
      </Button>
      <ul className="space-y-1">
        {approvals.map((row) => (
          <li key={`${row.id}-approve`} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs text-slate-300">{row.name}</span>
            <Button
              type="button"
              variant="secondary"
              className="shrink-0 px-2 py-1 text-[11px]"
              disabled={row.approveDisabled}
              onClick={() => onApprove(row.id)}
            >
              {row.approveLabel}
            </Button>
          </li>
        ))}
      </ul>
      {emailPanel}
    </div>
  );
}