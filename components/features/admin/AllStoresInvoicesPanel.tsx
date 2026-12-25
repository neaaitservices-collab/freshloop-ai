'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAdminStoreSwitch } from '@/components/features/admin/AdminStoreSwitchProvider';
import type {
  AllStoresInvoiceListResult,
  AllStoresInvoiceRow,
} from '@/lib/domains/receiving/allStoresInvoiceList';
import { formatCad } from '@/lib/utils/money';
import { cn } from '@/lib/utils/cn';
import { FOCUS_RING } from '@/lib/ui/focusRing';

type StatusFilter = 'all' | 'queue' | 'received';

type Payload = Pick<AllStoresInvoiceListResult, 'stores' | 'rows' | 'counts'>;

export function AllStoresInvoicesPanel() {
  const router = useRouter();
  const storeSwitch = useAdminStoreSwitch();
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [storeId, setStoreId] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [navBusy, setNavBusy] = useState(false);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (storeId && storeId !== 'all') params.set('store', storeId);
    if (status !== 'all') params.set('status', status);
    if (search.trim()) params.set('q', search.trim());
    return params.toString();
  }, [search, status, storeId]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        setLoading(true);
        setError(null);
        try {
          const path = query
            ? `/api/admin/invoices/all-stores?${query}`
            : '/api/admin/invoices/all-stores';
          const res = await fetch(path, { cache: 'no-store' });
          const json = (await res.json().catch(() => null)) as
            | ({ success?: boolean } & Payload)
            | { error?: string }
            | null;
          if (cancelled) return;
          if (!res.ok || !json || !('success' in json && json.success)) {
            setError(
              typeof json === 'object' && json && 'error' in json && json.error
                ? String(json.error)
                : 'Invoices could not be loaded.'
            );
            setPayload(null);
            return;
          }
          setPayload({ stores: json.stores, rows: json.rows, counts: json.counts });
        } catch {
          if (!cancelled) {
            setError('Invoices could not be loaded.');
            setPayload(null);
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const onRowClick = useCallback(
    async (row: AllStoresInvoiceRow) => {
      if (!storeSwitch || navBusy || storeSwitch.isSwitching) return;
      setNavBusy(true);
      storeSwitch.clearError();
      const ok = await storeSwitch.switchStore(row.storeId);
      setNavBusy(false);
      if (ok !== true) return;
      if (row.kind === 'received') {
        router.push(`/admin/invoices/${row.id}`);
      } else {
        router.push('/receive');
      }
    },
    [navBusy, router, storeSwitch]
  );

  const subtitle = payload
    ? `${payload.counts.inQueue} in queue · ${payload.counts.received} received`
    : loading
      ? 'Loading…'
      : '';

  return (
    <PanelSection title="Invoices · all stores" subtitle={subtitle} error={error ?? storeSwitch?.error}>
      <div className="space-y-3">
        <label className="block min-w-0">
          <span className="sr-only">Search invoices</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Invoice number or supplier…"
            className="min-h-11 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm font-semibold text-slate-100 placeholder:text-slate-500"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="min-w-0 flex-1 sm:flex-none">
            <span className="sr-only">Store</span>
            <select
              value={storeId}
              onChange={(event) => setStoreId(event.target.value)}
              className="min-h-11 w-full min-w-[10rem] rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm font-semibold text-slate-200 sm:w-auto"
            >
              <option value="all">All stores</option>
              {payload?.stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'queue', label: 'In Queue' },
                { id: 'received', label: 'Received' },
              ] as const
            ).map((chip) => (
              <FilterChip
                key={chip.id}
                active={status === chip.id}
                onClick={() => setStatus(chip.id)}
                label={chip.label}
              />
            ))}
          </div>
        </div>
      </div>

      {loading && !payload ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="h-16 animate-pulse rounded-xl bg-slate-900/60" aria-hidden />
          ))}
        </div>
      ) : !payload || payload.rows.length === 0 ? (
        <p className="text-sm font-semibold text-slate-400">No matching invoices.</p>
      ) : (
        <ul className="space-y-2">
          {payload.rows.map((row) => (
            <li key={`${row.kind}-${row.id}`}>
              <button
                type="button"
                disabled={navBusy || storeSwitch?.isSwitching}
                onClick={() => void onRowClick(row)}
                className={cn(
                  'w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-3 text-left hover:bg-slate-900/70',
                  FOCUS_RING
                )}
              >
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <p className="min-w-0 truncate font-black text-slate-50">
                    {row.invoiceNumber ? `Invoice #${row.invoiceNumber}` : 'Invoice'}
                  </p>
                  <InvoiceRowMeta row={row} />
                </div>
                <InvoiceRowDetail row={row} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}

function InvoiceRowMeta({ row }: { row: AllStoresInvoiceRow }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-200">
        {row.storeName}
      </span>
      {row.kind === 'queue' ? (
        <span className="rounded-md bg-amber-950/70 px-2 py-0.5 text-[11px] font-bold text-amber-200">
          In Queue
        </span>
      ) : (
        <span className="rounded-md bg-emerald-950/70 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
          Received
        </span>
      )}
    </div>
  );
}

function InvoiceRowDetail({ row }: { row: AllStoresInvoiceRow }) {
  const total =
    row.kind === 'received' ? formatCad(row.total) : formatCad(row.total > 0 ? row.total : null);
  return (
    <div className="mt-2 flex items-end justify-between gap-3">
      <p className="min-w-0 truncate text-sm font-semibold text-slate-400">
        {row.supplierName}
        {row.date ? ` · ${row.date}` : ''}
        {row.kind === 'received' ? ` · ${row.lineCount} ${row.lineCount === 1 ? 'line' : 'lines'}` : ''}
      </p>
      <p className="shrink-0 font-mono text-sm font-black tabular-nums text-slate-50">{total}</p>
    </div>
  );
}

function PanelSection({
  title,
  subtitle,
  error,
  children,
}: {
  title: string;
  subtitle: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/40 p-4" aria-label={title}>
      <header>
        <h2 className="text-base font-black text-slate-50">{title}</h2>
        <p className="text-xs font-semibold text-slate-500">{subtitle}</p>
      </header>
      {error ? (
        <p role="alert" className="text-sm font-semibold text-rose-200">
          {error}
        </p>
      ) : null}
      {children}
    </section>
  );
}

function FilterChip({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 items-center rounded-lg border px-3 text-xs font-black',
        FOCUS_RING,
        active
          ? 'border-blue-800/60 bg-blue-900/50 text-blue-50'
          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
      )}
    >
      {label}
    </button>
  );
}