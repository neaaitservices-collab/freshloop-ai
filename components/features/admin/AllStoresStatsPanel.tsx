'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AllStoresRollupRow } from '@/lib/domains/stats/allStoresRollup';
import type { PeriodRangeRequest } from '@/lib/domains/stats/adminPeriodClient';
import { formatCad } from '@/lib/utils/money';

function rollupQuery(request: PeriodRangeRequest): string {
  if (typeof request === 'string') {
    return `preset=${encodeURIComponent(request)}`;
  }
  const params = new URLSearchParams();
  params.set('from', request.from);
  params.set('to', request.to);
  return params.toString();
}

function moneyCell(value: number | null): string {
  if (value == null) return '—';
  return formatCad(value);
}

function varianceCell(value: number | null): string {
  if (value == null) return '—';
  if (value === 0) return formatCad(0);
  const magnitude = formatCad(Math.abs(value));
  return value > 0 ? `+${magnitude}` : `−${magnitude}`;
}

function RollupRow({ row, bold }: { row: AllStoresRollupRow; bold?: boolean }) {
  const rowClass = bold ? 'border-t-2 border-slate-600 font-black' : 'border-t border-slate-800';
  return (
    <tr className={rowClass}>
      <td className="py-3 pr-3 font-semibold text-slate-100">{row.name}</td>
      <td className="py-3 pr-3 text-right font-mono text-sm tabular-nums text-slate-100">
        {moneyCell(row.netSales)}
      </td>
      <td className="py-3 pr-3 text-right font-mono text-sm tabular-nums text-slate-100">
        {moneyCell(row.cogs)}
      </td>
      <td className="py-3 pr-3 text-right font-mono text-sm tabular-nums text-slate-100">
        {moneyCell(row.grossProfit)}
      </td>
      <td className="py-3 pr-3 text-right font-mono text-sm tabular-nums text-slate-100">
        {moneyCell(row.knownWaste)}
      </td>
      <td className="py-3 pr-3 text-right font-mono text-sm tabular-nums text-slate-100">
        {varianceCell(row.netCountVariance)}
      </td>
      <td className="py-3 text-right font-mono text-sm tabular-nums text-slate-100">
        {moneyCell(row.inventoryOnHand)}
      </td>
    </tr>
  );
}

export function AllStoresStatsPanel({ request }: { request: PeriodRangeRequest }) {
  const query = useMemo(() => rollupQuery(request), [request]);
  const [loading, setLoading] = useState(true);
  const [stores, setStores] = useState<AllStoresRollupRow[] | null>(null);
  const [total, setTotal] = useState<AllStoresRollupRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetch(`/api/admin/stats/all-stores?${query}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('rollup failed');
        return res.json() as Promise<{
          success?: boolean;
          stores?: AllStoresRollupRow[];
          total?: AllStoresRollupRow;
        }>;
      })
      .then((json) => {
        if (cancelled || !json.success) return;
        setStores(json.stores ?? null);
        setTotal(json.total ?? null);
      })
      .catch(() => {
        if (!cancelled) {
          setStores(null);
          setTotal(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query]);

  if (loading) {
    return (
      <div className="mb-4 h-24 animate-pulse rounded-lg bg-slate-800" aria-busy="true" aria-label="All stores comparison" />
    );
  }
  if (!stores?.length || !total) return null;

  return (
    <div className="mb-4 overflow-x-auto rounded-xl border border-slate-700/80 bg-slate-900/40 p-3">
      <p className="pb-2 text-xs font-bold uppercase tracking-wide text-slate-500">All stores</p>
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead>
          <tr className="text-[11px] uppercase tracking-wider text-slate-500">
            <th className="py-2 pr-3 font-bold">Store</th>
            <th className="py-2 pr-3 text-right font-bold">Net sales</th>
            <th className="py-2 pr-3 text-right font-bold">COGS</th>
            <th className="py-2 pr-3 text-right font-bold">Gross profit</th>
            <th className="py-2 pr-3 text-right font-bold">Known waste</th>
            <th className="py-2 pr-3 text-right font-bold">Net count var.</th>
            <th className="py-2 text-right font-bold">Inventory on hand</th>
          </tr>
        </thead>
        <tbody>
          {stores.map((row) => (
            <RollupRow key={row.storeId} row={row} />
          ))}
          <RollupRow row={total} bold />
        </tbody>
      </table>
    </div>
  );
}