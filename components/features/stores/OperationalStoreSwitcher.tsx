'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { cn } from '@/lib/utils/cn';

export const ALL_STORES_SCOPE_VALUE = '__all__';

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
  onScopeChange?: (value: string) => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const concreteId = activeStoreId ?? stores[0]?.id ?? '';
  const [selectedId, setSelectedId] = useState(selectedValue ?? concreteId);

  const resolvedValue = selectedValue ?? selectedId;
  const showSwitcher = allowAllStores ? stores.length >= 1 : stores.length >= 2;
  if (!showSwitcher) return null;

  const switchStore = async (storeId: string) => {
    if (!storeId || storeId === activeStoreId || busy || isPending) return;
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
      onScopeChange?.(storeId);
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
      onScopeChange?.(ALL_STORES_SCOPE_VALUE);
      return;
    }
    if (value === activeStoreId) {
      setSelectedId(value);
      onScopeChange?.(value);
      return;
    }
    void switchStore(value);
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl px-3 pt-3 sm:px-6">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="flex w-full min-w-0 max-w-full items-center gap-2 text-xs font-bold text-slate-300 sm:w-auto">
          <span className="shrink-0">Store:</span>
          <select
            aria-label="Store"
            value={resolvedValue}
            disabled={busy || isPending}
            onChange={(event) => onSelect(event.target.value)}
            className={cn(
              'min-h-11 min-w-0 max-w-full flex-1 rounded-lg border border-slate-700 bg-slate-900/60 px-3 text-xs font-bold text-slate-100 sm:flex-none sm:min-w-[10rem]',
              FOCUS_RING
            )}
          >
            {allowAllStores ? (
              <option value={ALL_STORES_SCOPE_VALUE}>All stores (read-only)</option>
            ) : null}
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
        {error ? (
          <p className="text-xs font-semibold text-rose-300" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}