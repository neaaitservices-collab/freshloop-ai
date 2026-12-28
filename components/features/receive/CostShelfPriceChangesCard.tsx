'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { formatCad } from '@/lib/utils/money';

type PriceChangeRow = {
  productId: string;
  itemName: string;
  oldUnitCost: number;
  newUnitCost: number;
  changePct: number;
  currentShelfPrice: number | null;
  suggested35: number | null;
  suggested40: number | null;
};

export function CostShelfPriceChangesCard({
  invoiceId,
  showDelegate,
}: {
  invoiceId: string;
  showDelegate: boolean;
}) {
  const [payload, setPayload] = useState<{
    vendorName: string;
    invoiceNumber: string;
    rows: PriceChangeRow[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [delegateAt, setDelegateAt] = useState<string | null>(null);
  const [delegateError, setDelegateError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/receiving-invoices/price-changes?invoiceId=${encodeURIComponent(invoiceId)}`
      );
      const json = (await response.json()) as {
        success?: boolean;
        vendorName?: string;
        invoiceNumber?: string;
        rows?: PriceChangeRow[];
      };
      if (!response.ok || !json.success || !json.rows) {
        setError('Price changes could not be loaded.');
        return;
      }
      setPayload({
        vendorName: json.vendorName ?? '',
        invoiceNumber: json.invoiceNumber ?? '',
        rows: json.rows,
      });
    } catch {
      setError('Price changes could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const delegate = async () => {
    setDelegateError(null);
    try {
      const response = await fetch('/api/receiving-invoices/retag-tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ invoiceId }),
      });
      if (!response.ok) {
        setDelegateError('Could not delegate. Try again.');
        return;
      }
      setDelegateAt(new Date().toLocaleTimeString());
    } catch {
      setDelegateError('Could not delegate. Try again.');
    }
  };

  if (!loading && error) {
    return (
      <section className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
        <p className="text-sm text-amber-200">{error}</p>
        <Button variant="secondary" className="mt-2 min-h-11" onClick={() => void load()}>
          Retry
        </Button>
      </section>
    );
  }

  if (!payload || payload.rows.length === 0) return null;

  return (
    <section className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Cost & shelf-price changes</h2>
          <p className="text-xs text-slate-400">
            {payload.vendorName} · Invoice # {payload.invoiceNumber} · {payload.rows.length} item(s)
          </p>
        </div>
        {showDelegate ? (
          <div className="flex flex-col items-start gap-1">
            <Button className="min-h-11 bg-emerald-400 text-slate-950 hover:bg-emerald-300" onClick={() => void delegate()}>
              Delegate re-tag to Store Manager
            </Button>
            {delegateAt ? (
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-200">
                Delegated to Store Manager · {delegateAt}
              </span>
            ) : null}
            {delegateError ? (
              <span className="text-xs text-amber-200">{delegateError}</span>
            ) : null}
          </div>
        ) : null}
      </div>
      <ul className="mt-3 divide-y divide-slate-800">
        {payload.rows.map((row) => (
          <li key={row.productId} className="py-3 text-sm text-slate-200">
            <p className="font-medium">{row.itemName}</p>
            <p className="mt-1 text-xs text-slate-400">
              Cost {formatCad(row.oldUnitCost)} → {formatCad(row.newUnitCost)}/unit
              <span
                className={
                  row.changePct >= 0
                    ? 'ml-2 rounded-full bg-rose-500/20 px-1.5 text-rose-200'
                    : 'ml-2 rounded-full bg-emerald-500/20 px-1.5 text-emerald-200'
                }
              >
                {row.changePct >= 0 ? '+' : ''}
                {row.changePct.toFixed(1)}%
              </span>
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Shelf {formatCad(row.currentShelfPrice ?? 0)} · New price:{' '}
              {formatCad(row.suggested35 ?? 0)} (35%) · {formatCad(row.suggested40 ?? 0)} (40%)
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}