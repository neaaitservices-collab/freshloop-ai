'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import {
  type AdminStoreSwitchInitial,
  useAdminStoreSwitch,
} from '@/components/features/admin/AdminStoreSwitchProvider';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { cn } from '@/lib/utils/cn';

type StoreRow = {
  id: string;
  name: string;
};

function scopeFromInitial(initial: AdminStoreSwitchInitial): {
  statsScope: string | 'all';
  activeStoreId: string | null;
} {
  const statsScope =
    initial.statsScope === 'all' ? 'all' : initial.statsScope;
  return {
    statsScope,
    activeStoreId: statsScope === 'all' ? null : statsScope,
  };
}

export function AdminStoreSwitcher({
  initial,
  multiStoreFeatureEnabled = true,
}: {
  initial?: AdminStoreSwitchInitial;
  multiStoreFeatureEnabled?: boolean;
}) {
  const { activeUser, loading } = useRole();
  const storeSwitch = useAdminStoreSwitch();
  const hasInitial = Boolean(initial?.isAdmin && initial.stores.length > 0);

  const [stores, setStores] = useState<StoreRow[] | null>(() =>
    initial?.isAdmin ? initial.stores : null
  );
  const initialScope = initial ? scopeFromInitial(initial) : null;
  const [activeStoreId, setActiveStoreId] = useState<string | null>(
    () => initialScope?.activeStoreId ?? null
  );
  const [statsScope, setStatsScope] = useState<string | 'all'>(
    () => initialScope?.statsScope ?? 'all'
  );
  const [open, setOpen] = useState(false);
  const [optimisticScope, setOptimisticScope] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const isAdmin = activeUser?.role === 'ADMIN';
  const resolvedNotAdmin = !loading && activeUser?.role !== 'ADMIN';

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/stores/active', { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as {
      success?: boolean;
      stores?: StoreRow[];
      activeStoreId?: string | null;
      statsScope?: string;
    };
    if (!json.success || !json.stores) return;
    setStores(json.stores);
    const scope =
      json.statsScope === 'all'
        ? 'all'
        : (json.statsScope ?? json.activeStoreId ?? json.stores[0]?.id ?? 'all');
    setStatsScope(scope);
    setActiveStoreId(scope === 'all' ? null : scope);
  }, []);

  useEffect(() => {
    if (initial) return;
    if (loading || !isAdmin) return;
    void load();
  }, [initial, isAdmin, load, loading]);

  useEffect(() => {
    if (!initial) return;
    setStores(initial.stores);
    const next = scopeFromInitial(initial);
    setStatsScope(next.statsScope);
    setActiveStoreId(next.activeStoreId);
    if (!storeSwitch?.isSwitching) {
      setOptimisticScope(null);
    }
  }, [initial, storeSwitch?.isSwitching]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  if (resolvedNotAdmin) return null;
  if (multiStoreFeatureEnabled === false) return null;

  if (!hasInitial) {
    if (loading || !isAdmin || !stores?.length) return null;
  } else if (!stores?.length) {
    return null;
  }

  const displayScope = optimisticScope ?? statsScope;
  const showAllStores = stores.length >= 2;
  const activeName =
    displayScope === 'all'
      ? 'All stores'
      : (stores.find((store) => store.id === displayScope)?.name ??
        stores.find((store) => store.id === activeStoreId)?.name ??
        stores[0]?.name ??
        'Store');

  const switching = storeSwitch?.isSwitching ?? false;
  const switchError = storeSwitch?.error ?? null;

  const switchStoreFallback = async (storeId: string) => {
    const res = await fetch('/api/admin/stores/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId }),
    });
    if (!res.ok) return;
    if (storeId === 'all') {
      setStatsScope('all');
      setActiveStoreId(null);
    } else {
      setStatsScope(storeId);
      setActiveStoreId(storeId);
    }
    window.location.reload();
  };

  const switchStore = async (storeId: string) => {
    setOpen(false);
    storeSwitch?.clearError();
    setOptimisticScope(storeId);
    if (storeSwitch) {
      const ok = await storeSwitch.switchStore(storeId);
      if (!ok) setOptimisticScope(null);
      return;
    }
    setOptimisticScope(null);
    await switchStoreFallback(storeId);
  };

  return (
    <div ref={rootRef} className="relative mr-3 shrink-0 sm:mr-6">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={switching}
        className={cn(
          'inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/60 px-3 text-xs font-bold text-slate-100',
          FOCUS_RING
        )}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-busy={switching || undefined}
      >
        <span className="max-w-[10rem] truncate">{activeName}</span>
        {switching ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" />
        )}
      </button>
      {switchError ? (
        <p className="mt-1 max-w-[12rem] text-xs text-rose-300" role="alert">
          {switchError}
        </p>
      ) : null}
      {open ? (
        <ul
          role="listbox"
          className="absolute left-0 z-50 mt-1 max-w-[calc(100vw-1.5rem)] min-w-[12rem] rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-lg sm:left-auto sm:right-0"
        >
          {showAllStores ? (
            <li key="all-stores">
              <button
                type="button"
                role="option"
                aria-selected={statsScope === 'all'}
                disabled={switching}
                className={cn(
                  'flex min-h-11 w-full items-center px-3 text-left text-xs font-bold text-slate-100 hover:bg-slate-800',
                  FOCUS_RING
                )}
                onClick={() => void switchStore('all')}
              >
                All stores
              </button>
            </li>
          ) : null}
          {stores.map((store) => (
            <li key={store.id}>
              <button
                type="button"
                role="option"
                aria-selected={statsScope === store.id}
                disabled={switching}
                className={cn(
                  'flex min-h-11 w-full items-center px-3 text-left text-xs font-bold text-slate-100 hover:bg-slate-800',
                  FOCUS_RING
                )}
                onClick={() => void switchStore(store.id)}
              >
                {store.name}
              </button>
            </li>
          ))}
          <li className="border-t border-slate-800">
            <a
              href="/admin/settings#stores"
              className={cn(
                'flex min-h-11 items-center px-3 text-left text-xs font-bold text-emerald-400 hover:bg-slate-800',
                FOCUS_RING
              )}
              onClick={() => setOpen(false)}
            >
              Manage stores
            </a>
          </li>
        </ul>
      ) : null}
    </div>
  );
}