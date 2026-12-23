'use client';

import { useCallback, useEffect, useState } from 'react';
import { DashboardCard } from '@/components/features/admin/DashboardCard';

type StoreRow = {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  hasRetailFloor: boolean;
  canTransferOut: boolean;
};

const DEFAULT_TZ = 'America/Toronto';

export function AdminStoresPanel() {
  const [stores, setStores] = useState<StoreRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    name: '',
    slug: '',
    timezone: DEFAULT_TZ,
    hasRetailFloor: true,
    canTransferOut: false,
  });

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch('/api/admin/stores', { cache: 'no-store' });
    const json = (await res.json()) as { success?: boolean; stores?: StoreRow[]; error?: string };
    if (!res.ok || !json.success || !json.stores) {
      setError(json.error || 'Stores could not be loaded.');
      return;
    }
    setStores(json.stores);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patchStore = async (
    id: string,
    patch: Partial<Pick<StoreRow, 'name' | 'timezone' | 'hasRetailFloor' | 'canTransferOut'>>
  ) => {
    setMessage(null);
    setError(null);
    const res = await fetch(`/api/admin/stores/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = (await res.json()) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) {
      setError(json.error || 'Store could not be updated.');
      return;
    }
    await load();
  };

  const createStore = async () => {
    setMessage(null);
    setError(null);
    const res = await fetch('/api/admin/stores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: draft.name,
        slug: draft.slug.trim() || undefined,
        timezone: draft.timezone.trim() || DEFAULT_TZ,
        hasRetailFloor: draft.hasRetailFloor,
        canTransferOut: draft.canTransferOut,
      }),
    });
    const json = (await res.json()) as { success?: boolean; error?: string; store?: StoreRow };
    if (!res.ok || !json.success) {
      setError(json.error || 'Store could not be created.');
      return;
    }
    setMessage(`Added ${json.store?.name ?? draft.name}.`);
    setDraft({
      name: '',
      slug: '',
      timezone: DEFAULT_TZ,
      hasRetailFloor: true,
      canTransferOut: false,
    });
    await load();
  };

  return (
    <DashboardCard title="Stores" aria-label="Stores">
      {error ? <p className="mb-3 text-sm text-rose-400">{error}</p> : null}
      {message ? <p className="mb-3 text-sm text-emerald-400">{message}</p> : null}

      <ul className="space-y-3">
        {(stores ?? []).map((store) => (
          <li
            key={store.id}
            className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-sm text-slate-200"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-slate-100">{store.name}</p>
                <p className="text-xs text-slate-400">
                  {store.slug} · {store.timezone}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-4 text-xs">
              <label className="inline-flex min-h-9 items-center gap-2">
                <input
                  type="checkbox"
                  checked={store.hasRetailFloor}
                  onChange={(e) => void patchStore(store.id, { hasRetailFloor: e.target.checked })}
                />
                Has retail floor
              </label>
              <label className="inline-flex min-h-9 items-center gap-2">
                <input
                  type="checkbox"
                  checked={store.canTransferOut}
                  onChange={(e) => void patchStore(store.id, { canTransferOut: e.target.checked })}
                />
                Can transfer out
              </label>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-6 border-t border-slate-800 pt-4">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Add store</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm"
            placeholder="Store name"
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          />
          <input
            className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm"
            placeholder="Slug (optional)"
            value={draft.slug}
            onChange={(e) => setDraft((d) => ({ ...d, slug: e.target.value }))}
          />
          <input
            className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm sm:col-span-2"
            placeholder="Timezone"
            value={draft.timezone}
            onChange={(e) => setDraft((d) => ({ ...d, timezone: e.target.value }))}
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-xs">
          <label className="inline-flex min-h-9 items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={draft.hasRetailFloor}
              onChange={(e) => setDraft((d) => ({ ...d, hasRetailFloor: e.target.checked }))}
            />
            Has retail floor
          </label>
          <label className="inline-flex min-h-9 items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={draft.canTransferOut}
              onChange={(e) => setDraft((d) => ({ ...d, canTransferOut: e.target.checked }))}
            />
            Can transfer out
          </label>
        </div>
        <button
          type="button"
          onClick={() => void createStore()}
          className="mt-3 min-h-11 rounded-lg bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-500"
        >
          Add store
        </button>
      </div>
    </DashboardCard>
  );
}