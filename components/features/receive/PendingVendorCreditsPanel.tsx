'use client';

import React, { useState } from 'react';
import { CheckCircle2, Loader2, PackageX } from 'lucide-react';
import type { ReceivingDispositionRow } from '@/lib/domains/receiving/receivingDisposition';
import {
  VENDOR_CREDIT_REASON_OPTIONS,
  type VendorCreditReason,
} from '@/lib/domains/receiving/vendorCreditReason';
import { formatCurrency } from '@/lib/domains/receiving/yieldPricing';

export function PendingVendorCreditsPanel({
  items,
  resolvingId,
  onMarkCredited,
  canResolve = false,
}: {
  items: ReceivingDispositionRow[];
  resolvingId: string | null;
  onMarkCredited: (id: string, creditReason: VendorCreditReason) => void;
  /** Store managers and admins mark a vendor credit received. */
  canResolve?: boolean;
}) {
  const [reasonById, setReasonById] = useState<Record<string, VendorCreditReason | ''>>({});
  const [reasonHint, setReasonHint] = useState<string | null>(null);

  if (items.length === 0) return null;

  const totalCases = items.reduce((sum, row) => sum + row.casesReceived, 0);
  const totalValue = items.reduce((sum, row) => sum + row.casesReceived * row.caseCost, 0);

  return (
    <section className="mb-5 overflow-hidden rounded-3xl border border-amber-500/30 bg-amber-950/20">
      <div className="flex flex-col gap-2 border-b border-amber-500/20 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2">
          <PackageX className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div>
            <h2 className="text-sm font-black text-amber-100">Pending vendor credit</h2>
            <p className="text-[11px] text-amber-200/70">
              {items.length} line{items.length === 1 ? '' : 's'} · {totalCases} cases ·{' '}
              {formatCurrency(totalValue)} at case cost
            </p>
          </div>
        </div>
      </div>
      {reasonHint ? (
        <p className="px-4 pt-2 text-xs text-amber-200" role="alert">
          {reasonHint}
        </p>
      ) : null}
      <ul className="divide-y divide-amber-500/10">
        {items.map((row) => {
          const chosen = reasonById[row.id] ?? '';
          return (
            <li
              key={row.id}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-white">{row.itemName}</p>
                <p className="text-[11px] text-slate-400">
                  {row.casesReceived} cases · {formatCurrency(row.caseCost)}/case · added{' '}
                  {new Date(row.createdAt).toLocaleDateString()}
                </p>
              </div>
              <div className="flex min-h-11 w-full shrink-0 flex-row items-center gap-2 sm:w-auto">
                <select
                  className="min-h-11 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-2 text-xs text-slate-200 sm:max-w-[9rem]"
                  value={chosen}
                  disabled={!canResolve || resolvingId === row.id}
                  onChange={(event) => {
                    const value = event.target.value as VendorCreditReason | '';
                    setReasonById((prev) => ({ ...prev, [row.id]: value }));
                    setReasonHint(null);
                  }}
                >
                  <option value="">Select reason</option>
                  {VENDOR_CREDIT_REASON_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (!canResolve) return;
                    if (!chosen) {
                      setReasonHint('Pick a reason first.');
                      return;
                    }
                    onMarkCredited(row.id, chosen);
                  }}
                  disabled={!canResolve || resolvingId === row.id}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-[11px] font-bold text-emerald-200 hover:bg-emerald-900/50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {resolvingId === row.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {canResolve ? 'Mark credited' : 'Store manager only'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}