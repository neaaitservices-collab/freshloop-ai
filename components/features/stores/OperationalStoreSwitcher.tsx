'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { cn } from '@/lib/utils/cn';

export function OperationalStoreSwitcher({
  stores,
  activeStoreId,
}: {
  stores: { id: string; name: string }[];
  activeStoreId: string | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState(activeStoreId ?? stores[0]?.id ?? '');

  if (stores.length < 2) return null;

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
      startTransition(() => {
        router.refresh();
      });
    } catch {
      setError('Store could not be switched.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="flex min-w-0 items-center gap-2 text-xs font-bold text-slate-300">
        Store:
        <select
          aria-label="Store"
          value={selectedId}
          disabled={busy || isPending}
          onChange={(event) => void switchStore(event.target.value)}
          className={cn(
            'min-h-11 min-w-[8rem] rounded-lg border border-slate-700 bg-slate-900/60 px-3 text-xs font-bold text-slate-100',
            FOCUS_RING
          )}
        >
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
  );
}
