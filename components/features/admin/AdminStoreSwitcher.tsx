'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { cn } from '@/lib/utils/cn';

type StoreRow = {
  id: string;
  name: string;
};

export function AdminStoreSwitcher() {
  const { activeUser, loading } = useRole();
  const router = useRouter();
  const [stores, setStores] = useState<StoreRow[] | null>(null);
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [statsScope, setStatsScope] = useState<string | 'all'>('all');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const isAdmin = activeUser?.role === 'ADMIN';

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
    if (loading || !isAdmin) return;
    void load();
  }, [isAdmin, load, loading]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  if (loading || !isAdmin || !stores?.length) return null;

  const showAllStores = stores.length >= 2;
  const activeName =
    statsScope === 'all'
      ? 'All stores'
      : (stores.find((store) => store.id === activeStoreId)?.name ?? stores[0]?.name ?? 'Store');

  const switchStore = async (storeId: string) => {
    setOpen(false);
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
    router.refresh();
  };

  return (
    <div ref={rootRef} className="relative mr-3 shrink-0 sm:mr-6">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/60 px-3 text-xs font-bold text-slate-100',
          FOCUS_RING
        )}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <span className="max-w-[10rem] truncate">{activeName}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" />
      </button>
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