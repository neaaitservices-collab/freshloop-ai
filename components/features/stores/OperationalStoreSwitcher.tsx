'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { cn } from '@/lib/utils/cn';

export const ALL_STORES_SCOPE_VALUE = '__all_stores__';

export function OperationalStoreSwitcher({
  stores,
  activeStoreId,
  allowAllStores = false,
  selectedValue,
  onScopeChange,
}: {
  stores: { id: string; name: string }[];
  activeStoreId: string | null;
  allowAllStores?: boolean;
  selectedValue?: string;
  onScopeChange?: (scope: 'mine' | 'all') => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const concreteId = activeStoreId ?? stores[0]?.id ?? '';
  const [selectedId, setSelectedId] = useState(
    selectedValue ?? (allowAllStores ? concreteId : concreteId)
  );

  const resolvedValue = selectedValue ?? selectedId;
  const showSwitcher = allowAllStores ? stores.length >= 1 : stores.length >= 2;
  if (!showSwitcher) return null;

  const switchStore = async (storeId: string) => {
    if (!storeId || storeId === selectedId || busy || isPending) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/stores/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId }),
      });
      const json = (await res.json().catch(() => null)) as
        | { success?: boolean; error?: string }
        | null;
      if (!res.ok || !json?.success) {
        setError(json?.error ?? 'Store could not be switched.');
        return;
      }
      setSelectedId(storeId);
      onScopeChange?.('mine');
      startTransition(() => {
        router.refresh();
      });
    } catch {
      setError('Store could not be switched.');
    } finally {
      setBusy(false);
    }
  };

  const onSelect = (value: string) => {
    if (value === ALL_STORES_SCOPE_VALUE) {
      setSelectedId(value);
      onScopeChange?.('all');
      return;
    }
    void switchStore(value);
  };

  const body = (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {showSwitcher ? (
        <label className="flex min-w-0 flex-1 items-center gap-2 text-xs font-bold text-slate-300 sm:flex-none">
          <span className="shrink-0 whitespace-nowrap">Store:</span>
          <select
            aria-label="Store"
            value={resolvedValue}
            disabled={busy || isPending}
            onChange={(event) => onSelect(event.target.value)}
            className={cn(
              'min-h-11 w-full max-w-[min(100%,14rem)] shrink rounded-lg border border-slate-700 bg-slate-900/60 px-3 text-xs font-bold text-slate-100 sm:w-auto',
              FOCUS_RING
            )}
          >
            {allowAllStores ? (
              <option value={ALL_STORES_SCOPE_VALUE}>All stores</option>
            ) : null}
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {error ? (
        <p className="text-xs font-semibold text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl px-3 pt-3 sm:px-6">{body}</div>
  );
}