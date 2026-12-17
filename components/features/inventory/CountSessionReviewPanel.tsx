'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountReviewLine } from '@/lib/domains/inventory/countSessions/countVariance';
import type { CountSessionStatus } from '@prisma/client';
import { formatCurrency, formatUnits } from '@/lib/domains/receiving/yieldPricing';

async function readJson<T>(response: Response): Promise<T> {
  const json = (await response.json()) as T & { error?: string; success?: boolean };
  if (!response.ok || json.success === false) {
    throw new Error(json.error || 'Request failed.');
  }
  return json;
}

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

export function CountSessionReviewPanel({
  sessionId,
  status,
  scopeLocation,
  busy,
  setBusy,
  setError,
  onSessionChange,
}: {
  sessionId: string;
  status: CountSessionStatus;
  scopeLocation: string | null;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (value: string | null) => void;
  onSessionChange: () => Promise<void>;
}) {
  const [lines, setLines] = useState<CountReviewLine[]>([]);
  const [loading, setLoading] = useState(true);

  const loadReview = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}/review`, { cache: 'no-store' });
      const data = await readJson<{ lines: CountReviewLine[] }>(response);
      setLines(data.lines);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load count review.');
    } finally {
      setLoading(false);
    }
  }, [sessionId, setError]);

  useEffect(() => {
    void loadReview();
  }, [loadReview]);

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      });
      await readJson(response);
      await onSessionChange();
      await loadReview();
      window.dispatchEvent(new Event('freshloop-inventory-updated'));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not approve count.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800">
      <h2 className="border-b border-slate-800 px-4 py-3 text-sm font-bold text-slate-200">Variance review</h2>
      {loading ? (
        <p className="px-4 py-3 text-sm text-slate-400">Loading review…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-500">
                <th className="px-3 py-2 font-bold uppercase tracking-wide">Item</th>
                <th className="px-3 py-2 font-bold uppercase tracking-wide">Location</th>
                <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">On hand</th>
                <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">Counted</th>
                <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">Δ units</th>
                <th className="px-3 py-2 text-right font-bold uppercase tracking-wide">Δ $</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {lines.map((line) => (
                <tr key={line.id}>
                  <td className="max-w-[8rem] truncate px-3 py-2 font-semibold text-white">
                    {line.productName}
                    {line.needsRecount ? (
                      <span className="ml-2 rounded-full border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                        Recount
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-300">
                    {scopeLocation == null ? 'All locations' : locationLabel(line.location)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-300">
                    {line.expectedQtyAtCount == null ? '—' : formatUnits(line.expectedQtyAtCount)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200">
                    {formatUnits(line.countedQty)} {line.unit}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200">
                    {formatSignedUnits(line.varianceUnits)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-200">
                    {formatSignedCurrency(line.varianceDollars)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {status === 'SUBMITTED' ? (
        <div className="border-t border-slate-800 px-4 py-3">
          <Button type="button" className="w-full" disabled={busy || loading} onClick={() => void approve()}>
            Approve count
          </Button>
        </div>
      ) : null}
    </section>
  );
}