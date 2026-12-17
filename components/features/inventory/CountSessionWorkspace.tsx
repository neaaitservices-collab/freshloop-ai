'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountLineStaffView, CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import { YIELD_MEASURE_UNITS } from '@/lib/domains/receiving/units';
import { isManager, type RoleName } from '@/lib/utils/roles';
import { CountSessionReviewPanel } from '@/components/features/inventory/CountSessionReviewPanel';

const UNITS = [...YIELD_MEASURE_UNITS];

type CatalogHit = { id: string; name: string; barcode: string | null };

async function readJson<T>(response: Response): Promise<T> {
  const json = (await response.json()) as T & { error?: string; success?: boolean };
  if (!response.ok || json.success === false) {
    throw new Error(json.error || 'Request failed.');
  }
  return json;
}

export function CountSessionWorkspace({
  sessionId,
  role,
  initialLocation,
}: {
  sessionId: string;
  role: RoleName;
  initialLocation?: string | null;
}) {
  const manager = isManager(role);
  const [session, setSession] = useState<CountSessionSummary | null>(null);
  const [lines, setLines] = useState<CountLineStaffView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [productId, setProductId] = useState('');
  const [location, setLocation] = useState(initialLocation ?? 'Main_Storage');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('units');
  const [pendingCredit, setPendingCredit] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(`/api/count-sessions/${sessionId}`, { cache: 'no-store' });
    const data = await readJson<{ session: CountSessionSummary; lines: CountLineStaffView[] }>(response);
    setSession(data.session);
    setLines(data.lines);
  }, [sessionId]);

  useEffect(() => {
    void load().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not load count.');
    });
  }, [load]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const handle = window.setTimeout(() => {
      void fetch(`/api/inventory/catalog-search?q=${encodeURIComponent(q)}`, { cache: 'no-store' })
        .then((response) => readJson<{ products?: CatalogHit[]; items?: CatalogHit[] }>(response))
        .then((data) =>
          setHits(
            (data.products ?? data.items ?? []).map((row: CatalogHit) => ({
              id: row.id,
              name: row.name,
              barcode: row.barcode ?? null,
            }))
          )
        )
        .catch(() => setHits([]));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [query]);

  const lineCountLabel = useMemo(() => {
    if (!session) return '';
    const scope = [
      session.scopeLocation ? locationLabel(session.scopeLocation) : null,
      session.scopeDepartment ?? null,
    ]
      .filter(Boolean)
      .join(' · ');
    return scope || 'Store count';
  }, [session]);

  const saveLine = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}/lines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          location,
          quantity: Number(quantity),
          unit,
          pendingVendorCredit: pendingCredit,
        }),
      });
      const data = await readJson<{ line: CountLineStaffView }>(response);
      setLines((prev) => {
        const rest = prev.filter((row) => row.id !== data.line.id);
        return [data.line, ...rest];
      });
      setQuery('');
      setProductId('');
      setQuantity('');
      window.dispatchEvent(new Event('freshloop-inventory-updated'));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save line.');
    } finally {
      setBusy(false);
    }
  };

  const submitSession = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/count-sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit' }),
      });
      const data = await readJson<{ session: CountSessionSummary }>(response);
      setSession(data.session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not submit count.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
      <div className="flex items-center justify-between gap-3">
        <Link href="/inventory/counts" className="text-sm font-semibold text-emerald-300">
          ← Counts
        </Link>
        {session ? (
          <span className="rounded-full border border-slate-700 px-3 py-1 text-xs font-bold text-slate-200">
            {session.status}
          </span>
        ) : null}
      </div>
      <div>
        <h1 className="text-xl font-black text-white">Physical count</h1>
        <p className="text-sm text-slate-400">{lineCountLabel}</p>
      </div>
      {error ? <p className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm text-rose-100">{error}</p> : null}

      {session?.status === 'DRAFT' ? (
        <section className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4">
          <label className="text-xs font-bold uppercase tracking-wide text-slate-500">Search or scan</label>
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setProductId('');
            }}
            placeholder="Product name or barcode"
            className="mt-2 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm text-white"
          />
          {hits.length > 0 ? (
            <ul className="mt-2 max-h-40 overflow-y-auto rounded-xl border border-slate-800">
              {hits.map((hit) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    className="flex w-full min-h-11 items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-900"
                    onClick={() => {
                      setProductId(hit.id);
                      setQuery(hit.name);
                      setHits([]);
                    }}
                  >
                    <span className="truncate font-semibold text-white">{hit.name}</span>
                    {hit.barcode ? (
                      <span className="ml-2 shrink-0 font-mono text-xs text-slate-400">{hit.barcode}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className={session.scopeLocation ? 'mt-4 grid grid-cols-2 gap-3' : 'mt-4'}>
            {session.scopeLocation ? (
              <label className="text-xs text-slate-400">
                Location
                <select
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-2 text-sm text-white"
                >
                  <option value="Main_Storage">{locationLabel('Main_Storage')}</option>
                  <option value="Retail_Floor">{locationLabel('Retail_Floor')}</option>
                  <option value="Kitchen_Prep">{locationLabel('Kitchen_Prep')}</option>
                  <option value="Deli_Grab_N_Go">{locationLabel('Deli_Grab_N_Go')}</option>
                </select>
              </label>
            ) : null}
            <label className="text-xs text-slate-400">
              Unit
              <select
                value={unit}
                onChange={(event) => setUnit(event.target.value)}
                className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-2 text-sm text-white"
              >
                {UNITS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="mt-3 block text-xs text-slate-400">
            Quantity counted
            <input
              inputMode="decimal"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-900 px-3 font-mono text-sm text-white"
            />
          </label>
          <label className="mt-3 flex items-center gap-2 text-xs text-amber-200">
            <input
              type="checkbox"
              checked={pendingCredit}
              onChange={(event) => setPendingCredit(event.target.checked)}
            />
            Not received / pending vendor credit
          </label>
          <Button
            type="button"
            className="mt-4 w-full"
            disabled={busy || !productId || quantity.trim() === ''}
            onClick={() => void saveLine()}
          >
            Save count line
          </Button>
        </section>
      ) : null}

      {manager && session?.status === 'DRAFT' ? (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void submitSession()}>
          Submit for review
        </Button>
      ) : null}

      <section className="rounded-2xl border border-slate-800">
        <h2 className="border-b border-slate-800 px-4 py-3 text-sm font-bold text-slate-200">
          {lines.length} line{lines.length === 1 ? '' : 's'}
        </h2>
        <ul className="divide-y divide-slate-800">
          {lines.map((line) => (
            <li key={line.id} className="px-4 py-3">
              <p className="truncate text-sm font-bold text-white">{line.productName}</p>
              <p className="font-mono text-xs text-slate-400">
                {line.countedQty} {line.unit} · {locationLabel(line.location)}
                {line.pendingVendorCredit ? ' · pending credit' : ''}
              </p>
            </li>
          ))}
        </ul>
      </section>

      {manager && session && (session.status === 'SUBMITTED' || session.status === 'APPROVED') ? (
        <CountSessionReviewPanel
          sessionId={sessionId}
          status={session.status}
          scopeLocation={session.scopeLocation}
          busy={busy}
          setBusy={setBusy}
          setError={setError}
          onSessionChange={load}
        />
      ) : null}
    </div>
  );
}