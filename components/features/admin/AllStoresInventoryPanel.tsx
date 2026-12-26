'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAdminStoreSwitch } from '@/components/features/admin/AdminStoreSwitchProvider';
import type {
  AllStoresCondensedInventoryResult,
  AllStoresCondensedInventoryRow,
} from '@/lib/domains/stats/allStoresCondensedInventory';
import { cn } from '@/lib/utils/cn';
import { FOCUS_RING } from '@/lib/ui/focusRing';

type StatusFilter = 'all' | 'low' | 'expiring';

type Payload = AllStoresCondensedInventoryResult;

function filterRows(
  rows: AllStoresCondensedInventoryRow[],
  department: string,
  status: StatusFilter,
  search: string
): AllStoresCondensedInventoryRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((row) => {
    if (department && department !== 'all' && row.department !== department) return false;
    if (status === 'low' && !row.anyLow) return false;
    if (status === 'expiring' && !row.anyExpiring) return false;
    if (q) {
      if (row.name.toLowerCase().includes(q)) return true;
      if (row.supplier?.toLowerCase().includes(q)) return true;
      if (row.origin?.toLowerCase().includes(q)) return true;
      return false;
    }
    return true;
  });
}

export function AllStoresInventoryPanel({
  apiPath = '/api/admin/inventory/all-stores',
  canSwitchStore = false,
  switchApiPath = '/api/stores/active',
  onSelectStore,
}: {
  apiPath?: string;
  canSwitchStore?: boolean;
  switchApiPath?: string;
  onSelectStore?: (storeId: string) => Promise<boolean>;
} = {}) {
  const router = useRouter();
  const storeSwitch = useAdminStoreSwitch();
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [navBusy, setNavBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(apiPath, { cache: 'no-store' });
        const json = (await res.json().catch(() => null)) as
          | ({ success?: boolean } & Payload)
          | { error?: string }
          | null;
        if (cancelled) return;
        if (!res.ok || !json || !('success' in json && json.success)) {
          setError(
            typeof json === 'object' && json && 'error' in json && json.error
              ? String(json.error)
              : 'Inventory could not be loaded.'
          );
          setPayload(null);
          return;
        }
        setPayload({ stores: json.stores, rows: json.rows });
      } catch {
        if (!cancelled) {
          setError('Inventory could not be loaded.');
          setPayload(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiPath]);

  const departments = useMemo(() => {
    if (!payload) return [];
    const set = new Set(payload.rows.map((row) => row.department));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [payload]);

  const visibleRows = useMemo(() => {
    if (!payload) return [];
    return filterRows(payload.rows, department, status, search);
  }, [payload, department, status, search]);

  const onCellClick = useCallback(
    async (storeId: string, onHand: number) => {
      if (onHand <= 0 || navBusy) return;
      if (storeSwitch) {
        if (storeSwitch.isSwitching) return;
        setNavBusy(true);
        storeSwitch.clearError();
        const ok = await storeSwitch.switchStore(storeId);
        setNavBusy(false);
        if (ok === true) {
          router.push('/inventory');
        }
        return;
      }
      if (!canSwitchStore) return;
      setNavBusy(true);
      try {
        const res = await fetch(switchApiPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeId }),
        });
        const json = (await res.json().catch(() => null)) as { success?: boolean } | null;
        const ok = res.ok && json?.success === true;
        if (ok && onSelectStore) {
          await onSelectStore(storeId);
        } else if (ok) {
          router.refresh();
        }
      } finally {
        setNavBusy(false);
      }
    },
    [canSwitchStore, navBusy, onSelectStore, router, storeSwitch, switchApiPath]
  );

  return (
    <PanelSection
      title="Inventory · all stores"
      subtitle={loading ? 'Loading…' : `${visibleRows.length} items`}
      error={error ?? storeSwitch?.error}
    >
      <div className="space-y-3">
        <label className="block min-w-0">
          <span className="sr-only">Search inventory</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Item, supplier, origin…"
            className="min-h-11 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm font-semibold text-slate-100 placeholder:text-slate-500"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="min-w-0 flex-1 sm:flex-none">
            <span className="sr-only">Department</span>
            <select
              value={department}
              onChange={(event) => setDepartment(event.target.value)}
              className="min-h-11 w-full min-w-[10rem] rounded-xl border border-slate-800 bg-slate-950 px-3 text-sm font-semibold text-slate-200 sm:w-auto"
            >
              <option value="all">All departments</option>
              {departments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'low', 'expiring'] as const).map((id) => (
              <FilterChip key={id} active={status === id} onClick={() => setStatus(id)} label={chipLabel(id)} />
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-12 animate-pulse rounded-xl bg-slate-900/60" aria-hidden />
          ))}
        </div>
      ) : visibleRows.length === 0 ? (
        <p className="text-sm font-semibold text-slate-400">No matching inventory.</p>
      ) : (
        <div className="max-w-full overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full min-w-[20rem] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-bold uppercase tracking-wide text-slate-500">
                <th className="sticky left-0 z-10 bg-slate-950 px-3 py-2.5 max-sm:px-1.5">Product</th>
                {payload?.stores.map((store) => (
                  <th key={store.id} className="px-2 py-2.5 text-right max-sm:px-1">
                    <span className="block max-w-[5.5rem] truncate max-sm:max-w-[3.5rem]" title={store.name}>
                      {store.name}
                    </span>
                  </th>
                ))}
                <th className="px-3 py-2.5 text-right max-sm:px-1.5">Total</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.productId} className="border-b border-slate-800/80">
                  <td className="sticky left-0 z-10 bg-slate-950 px-3 py-2.5 max-sm:px-1.5">
                    <div className="min-w-[8rem] max-w-[12rem] max-sm:min-w-[6rem] max-sm:max-w-[7.5rem]">
                      <p className="truncate font-bold text-slate-100">{row.name}</p>
                      <p className="truncate text-xs font-semibold text-slate-500">{row.department}</p>
                      <ProductRowBadges row={row} />
                    </div>
                  </td>
                  {payload?.stores.map((store) => {
                    const cell = row.cells[store.id] ?? { onHand: 0, low: false, expiring: false };
                    const interactive = Boolean(storeSwitch) || canSwitchStore;
                    return (
                      <td key={store.id} className="px-2 py-2.5 text-right max-sm:px-1">
                        {interactive ? (
                          <button
                            type="button"
                            disabled={cell.onHand <= 0 || navBusy || storeSwitch?.isSwitching}
                            onClick={() => void onCellClick(store.id, cell.onHand)}
                            className={cn(
                              'inline-flex min-h-11 min-w-[2.75rem] flex-col items-end justify-center rounded-lg px-1 font-mono text-sm font-bold tabular-nums max-sm:min-w-[2.25rem] max-sm:px-0.5',
                              FOCUS_RING,
                              cell.onHand > 0 ? 'text-slate-50 hover:bg-slate-900' : 'text-slate-600',
                              cell.low && 'text-amber-300',
                              cell.expiring && !cell.low && 'text-rose-300'
                            )}
                          >
                            <span>{cell.onHand}</span>
                            {cell.low ? (
                              <span className="text-[10px] font-black uppercase tracking-wide text-amber-300/90">
                                Low
                              </span>
                            ) : cell.expiring ? (
                              <span className="text-[10px] font-black uppercase tracking-wide text-rose-300/90">
                                Exp
                              </span>
                            ) : null}
                          </button>
                        ) : (
                          <span
                            className={cn(
                              'inline-flex min-h-11 min-w-[2.75rem] flex-col items-end justify-center px-1 font-mono text-sm font-bold tabular-nums max-sm:min-w-[2.25rem] max-sm:px-0.5',
                              cell.onHand > 0 ? 'text-slate-50' : 'text-slate-600',
                              cell.low && 'text-amber-300',
                              cell.expiring && !cell.low && 'text-rose-300'
                            )}
                          >
                            <span>{cell.onHand}</span>
                            {cell.low ? (
                              <span className="text-[10px] font-black uppercase tracking-wide text-amber-300/90">
                                Low
                              </span>
                            ) : cell.expiring ? (
                              <span className="text-[10px] font-black uppercase tracking-wide text-rose-300/90">
                                Exp
                              </span>
                            ) : null}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2.5 text-right font-mono text-sm font-black tabular-nums text-slate-50 max-sm:px-1.5">
                    {row.total}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PanelSection>
  );
}

function chipLabel(id: StatusFilter): string {
  if (id === 'low') return 'Low';
  if (id === 'expiring') return 'Expiring';
  return 'All';
}

function ProductRowBadges({ row }: { row: AllStoresCondensedInventoryRow }) {
  if (!row.anyLow && !row.anyExpiring) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {row.anyLow ? (
        <span className="rounded bg-amber-950/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">Low</span>
      ) : null}
      {row.anyExpiring ? (
        <span className="rounded bg-rose-950/80 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">Exp</span>
      ) : null}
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