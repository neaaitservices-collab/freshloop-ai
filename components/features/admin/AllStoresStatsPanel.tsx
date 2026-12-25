'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AllStoresRollupRow } from '@/lib/domains/stats/allStoresRollup';
import type { PeriodRangeRequest } from '@/lib/domains/stats/adminPeriodClient';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import {
  formatStoreMoney,
  formatStoreVariance,
  storeCardIsInactive,
  storeTotalStripText,
  storesCountLabel,
} from '@/lib/domains/ui/adminStatsStoreCards';
import { useAdminStoreSwitch } from '@/components/features/admin/AdminStoreSwitchProvider';
import { cn } from '@/lib/utils/cn';

function rollupQuery(request: PeriodRangeRequest): string {
  if (typeof request === 'string') {
    return `preset=${encodeURIComponent(request)}`;
  }
  const params = new URLSearchParams();
  params.set('from', request.from);
  params.set('to', request.to);
  return params.toString();
}

function StoreCard({
  row,
  onSelect,
  pending,
}: {
  row: AllStoresRollupRow;
  onSelect: (storeId: string) => void;
  pending: boolean;
}) {
  const inactive = storeCardIsInactive(row);
  const variance = formatStoreVariance(row.netCountVariance);
  const varianceNegative = row.netCountVariance != null && row.netCountVariance < 0;

  if (inactive) {
    return (
      <button
        type="button"
        disabled={pending}
        aria-label={`View ${row.name}`}
        className={cn(
          'flex min-h-11 w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-left hover:bg-slate-800/40',
          FOCUS_RING
        )}
        onClick={() => onSelect(row.storeId)}
      >
        <span className="font-bold text-slate-50">{row.name}</span>
        <span className="flex items-center gap-1 text-sm font-semibold text-slate-500">
          No activity
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`View ${row.name}`}
      className={cn(
        'w-full rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-left hover:bg-slate-800/40',
        FOCUS_RING
      )}
      onClick={() => onSelect(row.storeId)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-slate-50">{row.name}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {(
          [
            { label: 'Sales', value: formatStoreMoney(row.netSales), className: 'text-slate-50' },
            { label: 'Profit', value: formatStoreMoney(row.grossProfit), className: 'text-emerald-400' },
            { label: 'Waste', value: formatStoreMoney(row.knownWaste), className: 'text-amber-300' },
          ] as const
        ).map((metric) => (
          <div key={metric.label}>
            <p className="text-xs text-slate-500">{metric.label}</p>
            <p className={cn('text-lg font-black tabular-nums whitespace-nowrap', metric.className)}>
              {metric.value}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-3 border-t border-slate-800 pt-2 text-xs text-slate-500">
        Count var.{' '}
        <span className={varianceNegative ? 'text-rose-400' : 'text-slate-400'}>{variance}</span>
        {' · '}
        Stock {formatStoreMoney(row.inventoryOnHand)}
      </p>
    </button>
  );
}

export function AllStoresStatsPanel({ request }: { request: PeriodRangeRequest }) {
  const query = useMemo(() => rollupQuery(request), [request]);
  const adminStoreSwitch = useAdminStoreSwitch();
  const [loading, setLoading] = useState(true);
  const [stores, setStores] = useState<AllStoresRollupRow[] | null>(null);
  const [total, setTotal] = useState<AllStoresRollupRow | null>(null);
  const [switchPending, setSwitchPending] = useState(false);
  const switchPendingCombined = switchPending || (adminStoreSwitch?.isSwitching ?? false);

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

  const selectStore = useCallback(
    async (storeId: string) => {
      if (adminStoreSwitch) {
        await adminStoreSwitch.switchStore(storeId);
        return;
      }
      setSwitchPending(true);
      try {
        const res = await fetch('/api/admin/stores/active', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeId }),
        });
        if (!res.ok) return;
        window.location.reload();
      } finally {
        setSwitchPending(false);
      }
    },
    [adminStoreSwitch]
  );

  if (loading) {
    return (
      <div className="mb-4 h-24 animate-pulse rounded-lg bg-slate-800" aria-busy="true" aria-label="All stores comparison" />
    );
  }
  if (!stores?.length || !total) return null;

  return (
    <section className="mb-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">STORES</p>
        <p className="text-xs font-semibold text-slate-500">{storesCountLabel(stores.length)}</p>
      </div>
      <ul role="list" className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {stores.map((row) => (
          <li key={row.storeId}>
            <StoreCard
              row={row}
              onSelect={(id) => void selectStore(id)}
              pending={switchPendingCombined}
            />
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between gap-3 border-y border-slate-800 py-3 text-sm">
        <span className="font-semibold text-slate-300">All stores</span>
        <span className="tabular-nums text-slate-400">{storeTotalStripText(total)}</span>
      </div>
    </section>
  );
}