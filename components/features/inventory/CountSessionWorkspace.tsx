'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { locationLabel } from '@/lib/domains/inventory/locationLabel';
import type { CountLineStaffView, CountQueueProduct, CountSessionSummary } from '@/lib/domains/inventory/countSessions/countSessionTypes';
import {
  buildQueueState,
  exactBarcodeMatch,
  findByQuery,
  firstOpenQueueIndex,
  nextUncountedAfter,
  prefillFor,
  queueIndexForProduct,
} from '@/lib/domains/inventory/countSessions/countQueue';
import { YIELD_MEASURE_UNITS } from '@/lib/domains/receiving/units';
import { canSubmitCountSession } from '@/lib/domains/inventory/countSessions/countSubmitAccess';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { useRole } from '@/components/auth/RoleProvider';
import { canManageInventory, type RoleName } from '@/lib/utils/roles';
import { CountSessionReviewPanel } from '@/components/features/inventory/CountSessionReviewPanel';
import { useDepartmentNames } from '@/hooks/use-department-options';
import { FOCUS_RING } from '@/lib/ui/focusRing';
import { cn } from '@/lib/utils/cn';

const UNITS = [...YIELD_MEASURE_UNITS];

type CatalogHit = { id: string; name: string; barcode: string | null };

type JumpList = 'counted' | 'skipped' | 'uncounted' | null;

function skippedStorageKey(sessionId: string): string {
  return `freshloop-count-skipped-${sessionId}`;
}

function readSkippedIds(sessionId: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.sessionStorage.getItem(skippedStorageKey(sessionId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string'));
  } catch {
    return new Set();
  }
}

function writeSkippedIds(sessionId: string, ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(skippedStorageKey(sessionId), JSON.stringify([...ids]));
}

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
  const { activeUser } = useRole();
  const extraRoles = activeUser?.extraRoles ?? [];
  const manager =
    canManageInventory(role) ||
    hasAnyRole({ role, extraRoles }, ['ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER']);
  const departmentNames = useDepartmentNames();
  const scopeDepartmentLabel = useCallback(
    (code: string | null | undefined) => {
      if (!code) return null;
      return departmentNames.get(code) ?? code;
    },
    [departmentNames]
  );
  const [session, setSession] = useState<CountSessionSummary | null>(null);
  const [lines, setLines] = useState<CountLineStaffView[]>([]);
  const [products, setProducts] = useState<CountQueueProduct[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() => readSkippedIds(sessionId));
  const [queueIndex, setQueueIndex] = useState(0);
  const [jumpList, setJumpList] = useState<JumpList>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [productId, setProductId] = useState('');
  const [location, setLocation] = useState(initialLocation ?? 'Main_Storage');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('units');
  const [pendingCredit, setPendingCredit] = useState(false);
  const qtyRef = useRef<HTMLInputElement>(null);
  const queueBootstrapped = useRef(false);
  const lastPrefilled = useRef<{ index: number; productId: string } | null>(null);
  const productsNeededRef = useRef(true);

  const lineByProduct = useMemo(() => {
    const map = new Map<string, CountLineStaffView>();
    for (const line of lines) map.set(line.productId, line);
    return map;
  }, [lines]);

  const queueState = useMemo(
    () => buildQueueState(products, lines, skippedIds),
  [products, lines, skippedIds]);

  const queueActive =
    Boolean(session?.scopeDepartment) &&
    session?.status === 'DRAFT' &&
    products.length > 0;

  const postLocation = session?.scopeLocation ?? 'Main_Storage';

  const load = useCallback(async () => {
    const sessionFetch = fetch(`/api/count-sessions/${sessionId}`, { cache: 'no-store' });
    const productsFetch = productsNeededRef.current
      ? fetch(`/api/count-sessions/${sessionId}/products`, { cache: 'no-store' })
          .then(async (response) => ({ status: 'fulfilled' as const, response }))
          .catch((reason: unknown) => ({ status: 'rejected' as const, reason }))
      : Promise.resolve({ status: 'skipped' as const });

    const [sessionResponse, productsSettled] = await Promise.all([
      sessionFetch,
      productsFetch,
    ]);

    const data = await readJson<{ session: CountSessionSummary; lines: CountLineStaffView[] }>(
      sessionResponse
    );
    setSession(data.session);
    setLines(data.lines);
    setLocation(data.session.scopeLocation ?? initialLocation ?? 'Main_Storage');

    const needProducts =
      data.session.status === 'DRAFT' && Boolean(data.session.scopeDepartment);
    productsNeededRef.current = needProducts;

    if (needProducts) {
      if (productsSettled.status === 'rejected') {
        setProducts([]);
        setProductsLoaded(false);
        throw productsSettled.reason;
      }
      let productsResponse: Response;
      if (productsSettled.status === 'fulfilled') {
        productsResponse = productsSettled.response;
      } else {
        productsResponse = await fetch(`/api/count-sessions/${sessionId}/products`, {
          cache: 'no-store',
        });
      }
      try {
        const productData = await readJson<{ products?: CountQueueProduct[] }>(productsResponse);
        setProducts(productData.products ?? []);
        setProductsLoaded(true);
      } catch (err: unknown) {
        setProducts([]);
        setProductsLoaded(false);
        throw err;
      }
    } else {
      setProducts([]);
      setProductsLoaded(false);
    }
  }, [initialLocation, sessionId]);

  useEffect(() => {
    setSkippedIds(readSkippedIds(sessionId));
    void load().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not load count.');
    });
  }, [load, sessionId]);

  useEffect(() => {
    if (!queueActive) {
      queueBootstrapped.current = false;
      return;
    }
    if (queueBootstrapped.current || products.length === 0) return;
    const { items } = buildQueueState(products, lines, skippedIds);
    setQueueIndex(firstOpenQueueIndex(items));
    queueBootstrapped.current = true;
  }, [queueActive, products, lines, skippedIds]);

  useEffect(() => {
    if (!queueActive) return;
    const item = queueState.items[queueIndex];
    if (!item) return;
    if (
      lastPrefilled.current?.index === queueIndex &&
      lastPrefilled.current?.productId === item.product.id
    ) {
      return;
    }
    lastPrefilled.current = { index: queueIndex, productId: item.product.id };
    const line = lineByProduct.get(item.product.id);
    const filled = prefillFor(item.product, line);
    setProductId(item.product.id);
    setUnit(filled.unit);
    setQuantity(filled.quantity);
    setPendingCredit(false);
    qtyRef.current?.focus();
  }, [queueActive, queueIndex, queueState.items, lineByProduct]);

  useEffect(() => {
    if (queueActive) {
      const q = query.trim();
      if (!q) {
        setHits([]);
        return;
      }
      setHits(
        findByQuery(products, q).map((row) => ({
          id: row.id,
          name: row.name,
          barcode: row.barcode,
        }))
      );
      return;
    }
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
  }, [query, products, queueActive]);

  const jumpToProduct = (targetId: string) => {
    const index = queueIndexForProduct(queueState.items, targetId);
    setQueueIndex(index);
    setJumpList(null);
    setQuery('');
    setHits([]);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || !queueActive) return;
    const match = exactBarcodeMatch(products, query);
    if (match) {
      event.preventDefault();
      jumpToProduct(match.id);
    }
  };

  const lineCountLabel = useMemo(() => {
    if (!session) return '';
    const scope = [
      session.scopeLocation ? locationLabel(session.scopeLocation) : null,
      session.scopeDepartment ? scopeDepartmentLabel(session.scopeDepartment) : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return scope || 'Store count';
  }, [session]);

  const persistLine = async (): Promise<CountLineStaffView | null> => {
    setBusy(true);
    setError(null);
    try {
      const targetProductId = queueActive
        ? (queueState.items[queueIndex]?.product.id ?? productId)
        : productId;
      const response = await fetch(`/api/count-sessions/${sessionId}/lines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: targetProductId,
          location: queueActive ? postLocation : location,
          quantity: Number(quantity),
          unit,
          pendingVendorCredit: pendingCredit,
        }),
      });
      const data = await readJson<{ line: CountLineStaffView }>(response);
      window.dispatchEvent(new Event('freshloop-inventory-updated'));
      return data.line;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save line.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const applySavedLine = (line: CountLineStaffView) => {
    const nextSkipped = new Set(skippedIds);
    nextSkipped.delete(line.productId);
    setSkippedIds(nextSkipped);
    writeSkippedIds(sessionId, nextSkipped);
    setLines((prev) => {
      const rest = prev.filter((row) => row.productId !== line.productId);
      return [line, ...rest];
    });
  };

  const saveLine = async () => {
    const line = await persistLine();
    if (!line) return;
    applySavedLine(line);
    if (!queueActive) {
      setQuery('');
      setProductId('');
      setQuantity('');
    }
  };

  const saveAndNext = async () => {
    const line = await persistLine();
    if (!line || !queueActive) return;
    const nextSkipped = new Set(skippedIds);
    nextSkipped.delete(line.productId);
    const updatedLines = [line, ...lines.filter((row) => row.productId !== line.productId)];
    applySavedLine(line);
    const items = buildQueueState(products, updatedLines, nextSkipped).items;
    const next = nextUncountedAfter(items, queueIndex);
    if (next != null) setQueueIndex(next);
    setQuantity('');
    setPendingCredit(false);
  };

  const skipCurrent = () => {
    if (!queueActive) return;
    const item = queueState.items[queueIndex];
    if (!item || item.status === 'counted') return;
    const nextSkipped = new Set(skippedIds);
    nextSkipped.add(item.product.id);
    setSkippedIds(nextSkipped);
    writeSkippedIds(sessionId, nextSkipped);
    const { items } = buildQueueState(products, lines, nextSkipped);
    const next = nextUncountedAfter(items, queueIndex);
    setQueueIndex(next ?? queueIndex);
    setQuantity('');
    setPendingCredit(false);
  };

  const submitSession = async () => {
    const openItems = queueState.counts.uncounted + queueState.counts.skipped;
    if (queueActive && openItems > 0) {
      const { uncounted, skipped } = queueState.counts;
      const ok = window.confirm(
        `${uncounted} not counted, ${skipped} skipped — submit anyway?`
      );
      if (!ok) return;
    }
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

  const currentItem = queueState.items[queueIndex];
  const allCounted = queueActive && queueState.counts.counted === queueState.counts.total;
  const deptEmpty =
    session?.status === 'DRAFT' &&
    Boolean(session.scopeDepartment) &&
    productsLoaded &&
    products.length === 0;

  const jumpRows = (kind: Exclude<JumpList, null>) =>
    queueState.items.filter((row) => row.status === kind);

  if (session === null && !error) {
    return (
      <div
        className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6"
        role="status"
        aria-busy="true"
      >
        <div className="h-5 w-24 animate-pulse rounded-xl bg-slate-800/80" />
        <div className="h-8 w-48 animate-pulse rounded-xl bg-slate-800/80" />
        <div className="h-32 w-full animate-pulse rounded-xl bg-slate-800/80" />
        <div className="h-48 w-full animate-pulse rounded-xl bg-slate-800/80" />
      </div>
    );
  }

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
        <p className="text-sm text-slate-400">
          {queueActive
            ? `${scopeDepartmentLabel(session?.scopeDepartment) ?? 'Department'} · ${queueState.counts.counted} of ${queueState.counts.total} counted`
            : lineCountLabel}
        </p>
      </div>
      {error ? <p className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm text-rose-100">{error}</p> : null}

      {session?.status === 'DRAFT' ? (
        <>
          <section className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4">
            <label className="text-xs font-bold uppercase tracking-wide text-slate-500">Search or scan</label>
            <input
              value={query}
              aria-label="Search or scan"
              onChange={(event) => {
                setQuery(event.target.value);
                if (!queueActive) setProductId('');
              }}
              onKeyDown={handleSearchKeyDown}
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
                        if (queueActive) {
                          jumpToProduct(hit.id);
                        } else {
                          setProductId(hit.id);
                          setQuery(hit.name);
                          setHits([]);
                        }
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
          </section>

          {queueActive ? (
            <section className="rounded-2xl border border-emerald-500/30 bg-slate-950/90 p-4">
              <div className="flex flex-wrap gap-2 text-xs font-semibold">
                <button
                  type="button"
                  className={cn(
                    'inline-flex min-h-11 items-center rounded-full border border-slate-700 px-3 py-1 text-slate-200',
                    FOCUS_RING
                  )}
                  onClick={() => setJumpList(jumpList === 'counted' ? null : 'counted')}
                >
                  Counted {queueState.counts.counted}
                </button>
                <button
                  type="button"
                  className={cn(
                    'inline-flex min-h-11 items-center rounded-full border border-slate-700 px-3 py-1 text-amber-200',
                    FOCUS_RING
                  )}
                  onClick={() => setJumpList(jumpList === 'skipped' ? null : 'skipped')}
                >
                  Skipped {queueState.counts.skipped}
                </button>
                <button
                  type="button"
                  className={cn(
                    'inline-flex min-h-11 items-center rounded-full border border-slate-700 px-3 py-1 text-sky-200',
                    FOCUS_RING
                  )}
                  onClick={() => setJumpList(jumpList === 'uncounted' ? null : 'uncounted')}
                >
                  Left {queueState.counts.uncounted}
                </button>
              </div>
              {jumpList ? (
                <ul className="mt-3 max-h-36 overflow-y-auto rounded-xl border border-slate-800">
                  {jumpRows(jumpList).map((row) => (
                    <li key={row.product.id}>
                      <button
                        type="button"
                        className="w-full px-3 py-2 text-left text-sm text-white hover:bg-slate-900"
                        onClick={() => jumpToProduct(row.product.id)}
                      >
                        {row.product.name}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}

              {allCounted ? (
                <p className="mt-4 text-center text-sm font-bold text-emerald-300">
                  All {queueState.counts.total} counted ✓
                </p>
              ) : null}
              {currentItem ? (
                <>
                  <p className="mt-4 text-xs font-bold uppercase tracking-wide text-slate-500">
                    Item {queueIndex + 1} of {queueState.counts.total}
                  </p>
                  <p className="mt-1 text-2xl font-black text-white">{currentItem.product.name}</p>
                  {currentItem.status === 'counted' && lineByProduct.get(currentItem.product.id) ? (
                    <p className="mt-1 text-xs text-slate-400">
                      Counted: {lineByProduct.get(currentItem.product.id)?.countedQty}{' '}
                      {lineByProduct.get(currentItem.product.id)?.unit}
                    </p>
                  ) : null}
                  <label className="mt-4 block text-xs text-slate-400">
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
                  <label className="mt-3 block text-xs text-slate-400">
                    Quantity counted
                    <input
                      ref={qtyRef}
                      inputMode="decimal"
                      value={quantity}
                      onChange={(event) => setQuantity(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        if (busy || quantity.trim() === '') return;
                        void (allCounted ? saveLine() : saveAndNext());
                      }}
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
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={skipCurrent}
                    >
                      Skip
                    </Button>
                    <Button
                      type="button"
                      disabled={busy || quantity.trim() === ''}
                      onClick={() => (allCounted ? void saveLine() : void saveAndNext())}
                    >
                      {allCounted ? 'Save count' : 'Save & Next'}
                    </Button>
                  </div>
                </>
              ) : null}
            </section>
          ) : null}

          {deptEmpty ? (
            <p className="text-sm text-slate-400">
              No active products in {scopeDepartmentLabel(session.scopeDepartment)} — use search.
            </p>
          ) : null}

          {!queueActive ? (
            <section className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4">
              <div className={session.scopeLocation ? 'grid grid-cols-2 gap-3' : ''}>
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
        </>
      ) : null}

      {canSubmitCountSession({ role, extraRoles, status: session?.status, assignedToMe: session?.assignedToMe }) ? (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void submitSession()}>
          Submit for review
        </Button>
      ) : null}

      {!manager && session?.status === 'SUBMITTED' ? (
        <p className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-100">
          Submitted for manager review.
        </p>
      ) : null}

      {!(manager && session && session.status !== 'DRAFT') ? (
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
      ) : null}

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