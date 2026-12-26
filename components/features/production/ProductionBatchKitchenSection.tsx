'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Package, PlayCircle, CheckCircle2, Send, Ban } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { MANAGER_ROLES } from '@/lib/auth/permissions';
import { hasAnyRole } from '@/lib/auth/effectiveRoles';
import { notifyInventoryUpdated } from '@/lib/domains/inventory/inventoryMoveClient';
import type { KitchenRecipeDefinition } from '@/lib/domains/manufacturing/types';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { cn } from '@/lib/utils/cn';

type BatchRow = {
  id: string;
  batchReferenceId: string;
  status: 'draft' | 'confirmed' | 'posted' | 'void';
  recipeId: string | null;
  outputProductId: string | null;
  outputQtyCases: string | number | null;
  totalCost: number | null;
  createdAt: string;
  recipe: { name: string } | null;
  outputProduct: { name: string } | null;
};

type PendingBatchAction = { id: string; action: 'post' | 'void' };

type BatchListError = { batchId: string; message: string };

export type ProductionBatchKitchenSectionProps = {
  manufacturingCatalog: KitchenRecipeDefinition[] | null;
  stockLevels: StockLevel[] | null;
  canExecuteBom: boolean;
  className?: string;
};

function deliManufacturedLevels(levels: StockLevel[] | null): StockLevel[] {
  if (!levels) return [];
  return levels
    .filter((row) => row.department === 'DELI_KITCHEN' && row.onHand > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function ProductionBatchKitchenSection({
  manufacturingCatalog,
  stockLevels,
  canExecuteBom,
  className,
}: ProductionBatchKitchenSectionProps) {
  const { activeUser } = useRole();
  const canVoidBatch =
    activeUser != null &&
    (MANAGER_ROLES.includes(activeUser.role) || hasAnyRole(activeUser, MANAGER_ROLES));
  const recipes = useMemo(
    () => (manufacturingCatalog ?? []).filter((r) => !r.readOnly && !r.fallback),
    [manufacturingCatalog]
  );
  const [selectedRecipeId, setSelectedRecipeId] = useState('');
  const [batchOutput, setBatchOutput] = useState(4);
  const [operationId, setOperationId] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'draft' | 'confirmed' | 'posted'>('idle');
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingBatch, setPendingBatch] = useState<PendingBatchAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<BatchListError | null>(null);
  const batchActionLock = useRef(false);
  const busy = loading || pendingBatch !== null;
  const deliLevels = useMemo(() => deliManufacturedLevels(stockLevels), [stockLevels]);

  const loadBatches = useCallback(async () => {
    try {
      const res = await fetch('/api/manufacturing/batch', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        batches?: BatchRow[];
      } | null;
      if (res.ok && json?.success && Array.isArray(json.batches)) {
        setBatches(json.batches);
      }
    } catch {
      // keep prior list
    }
  }, []);

  useEffect(() => {
    if (canExecuteBom) void loadBatches();
  }, [canExecuteBom, loadBatches]);

  useEffect(() => {
    if (!selectedRecipeId && recipes[0]?.recipeId) {
      setSelectedRecipeId(recipes[0].recipeId);
      const y = recipes[0].standardBatchYield;
      if (typeof y === 'number' && y > 0) setBatchOutput(y);
    }
  }, [recipes, selectedRecipeId]);

  const resetFlow = useCallback(() => {
    setOperationId(null);
    setPhase('idle');
    setError(null);
  }, []);

  const postJson = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/manufacturing/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as {
      success?: boolean;
      error?: string;
      message?: string;
      code?: string;
    } | null;
    if (!res.ok) {
      throw new Error(json?.error || json?.message || 'Request failed');
    }
    return json;
  };

  const handleStart = async () => {
    if (!canExecuteBom || !selectedRecipeId) return;
    setLoading(true);
    setError(null);
    try {
      const id = crypto.randomUUID();
      await postJson({ action: 'start', operation_id: id, recipe_id: selectedRecipeId });
      setOperationId(id);
      setPhase('draft');
      await loadBatches();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start batch');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!operationId || !selectedRecipeId) return;
    setLoading(true);
    setError(null);
    try {
      await postJson({
        action: 'confirm',
        operation_id: operationId,
        recipe_id: selectedRecipeId,
        batch_output: batchOutput,
      });
      setPhase('confirmed');
      await loadBatches();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm batch');
    } finally {
      setLoading(false);
    }
  };

  const handlePost = async () => {
    if (!operationId || !selectedRecipeId || batchActionLock.current) return;
    batchActionLock.current = true;
    setLoading(true);
    setError(null);
    setListError(null);
    try {
      await postJson({
        action: 'post',
        operation_id: operationId,
        recipe_id: selectedRecipeId,
        batch_output: batchOutput,
        enforce_stock_check: true,
      });
      setPhase('posted');
      notifyInventoryUpdated();
      await loadBatches();
      resetFlow();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not post batch');
    } finally {
      batchActionLock.current = false;
      setLoading(false);
    }
  };

  const runBatchAction = async (
    batchId: string,
    action: 'post' | 'void',
    fallback: string
  ) => {
    if (!canExecuteBom || batchActionLock.current) return;
    if (action === 'void' && !canVoidBatch) return;
    batchActionLock.current = true;
    setPendingBatch({ id: batchId, action });
    setError(null);
    setListError(null);
    try {
      await postJson(
        action === 'post'
          ? { action: 'post', operation_id: batchId }
          : { action: 'void', operation_id: batchId }
      );
      notifyInventoryUpdated();
      if (operationId === batchId) resetFlow();
      await loadBatches();
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : fallback;
      setListError({ batchId, message });
    } finally {
      batchActionLock.current = false;
      setPendingBatch(null);
    }
  };

  if (!canExecuteBom) return null;

  return (
    <section
      className={cn(
        'rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 shadow-lg backdrop-blur',
        className
      )}
      aria-label="Production batches and deli stock"
    >
      <div className="mb-4 flex items-center gap-2">
        <Package className="h-5 w-5 text-emerald-400" aria-hidden />
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-200">
          Kitchen batches → Deli
        </h2>
      </div>

      {error ? (
        <p className="mb-3 text-xs font-medium text-rose-300" role="alert">
          {error}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <label className="block text-xs font-semibold text-slate-400">
            Recipe
            <select
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              value={selectedRecipeId}
              onChange={(e) => {
                setSelectedRecipeId(e.target.value);
                resetFlow();
              }}
              disabled={busy || phase !== 'idle'}
            >
              {recipes.map((r) => (
                <option key={r.recipeId} value={r.recipeId}>
                  {r.recipeName}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-400">
            Batch output (units)
            <input
              type="number"
              min={0.01}
              step={0.01}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              value={batchOutput}
              onChange={(e) => setBatchOutput(Number(e.target.value))}
              disabled={busy || phase === 'posted'}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {phase === 'idle' ? (
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                onClick={() => void handleStart()}
                disabled={busy || !selectedRecipeId}
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
                Start batch
              </button>
            ) : null}
            {phase === 'draft' ? (
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-50"
                onClick={() => void handleConfirm()}
                disabled={busy}
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Confirm quantities
              </button>
            ) : null}
            {phase === 'confirmed' ? (
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3 py-2 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
                onClick={() => void handlePost()}
                disabled={busy}
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Post to ledger
              </button>
            ) : null}
            {phase !== 'idle' ? (
              <button
                type="button"
                className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                onClick={resetFlow}
                disabled={busy}
              >
                Cancel
              </button>
            ) : null}
          </div>
          {operationId ? (
            <p className="text-[10px] text-slate-500">Operation {operationId.slice(0, 8)}…</p>
          ) : null}
        </div>

        <div>
          <h3 className="mb-2 text-xs font-bold uppercase text-slate-500">Deli on hand</h3>
          <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-slate-300">
            {deliLevels.length === 0 ? (
              <li className="text-slate-500">No deli kitchen stock on shelf yet.</li>
            ) : (
              deliLevels.map((row) => (
                <li key={row.productId} className="flex justify-between gap-2 border-b border-slate-800/60 py-1">
                  <span>{row.name}</span>
                  <span className="font-mono text-emerald-300">{row.onHand}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>

      <div className="mt-4 border-t border-slate-800 pt-3">
        <h3 className="mb-2 text-xs font-bold uppercase text-slate-500">Recent batches</h3>
        <ul className="space-y-2 text-xs">
          {batches.length === 0 ? (
            <li className="text-slate-500">No batches yet.</li>
          ) : (
            batches.map((b) => (
              <li
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950/50 px-2 py-1.5"
              >
                <span className="text-slate-300">
                  {b.recipe?.name ?? 'Recipe'} → {b.outputProduct?.name ?? 'Product'}{' '}
                  <span className="text-slate-500">({b.status})</span>
                </span>
                <span className="flex flex-wrap items-center gap-1">
                  {b.status === 'confirmed' ? (
                    <>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded border border-sky-800/60 bg-sky-950/40 px-2 py-0.5 text-[10px] font-bold text-sky-200 hover:bg-sky-900/50 disabled:opacity-50"
                        onClick={() => void runBatchAction(b.id, 'post', 'Could not post batch')}
                        disabled={busy}
                      >
                        {pendingBatch?.id === b.id && pendingBatch.action === 'post' ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        Post to ledger
                      </button>
                      {canVoidBatch ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded border border-slate-600 px-2 py-0.5 text-[10px] font-bold text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                          onClick={() => void runBatchAction(b.id, 'void', 'Could not cancel batch')}
                          disabled={busy}
                        >
                          {pendingBatch?.id === b.id && pendingBatch.action === 'void' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Ban className="h-3 w-3" />
                          )}
                          Cancel
                        </button>
                      ) : null}
                    </>
                  ) : null}
                  {b.status === 'posted' && canVoidBatch ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded border border-rose-800/60 px-2 py-0.5 text-[10px] font-bold text-rose-300 hover:bg-rose-950/40 disabled:opacity-50"
                      onClick={() => void runBatchAction(b.id, 'void', 'Could not void batch')}
                      disabled={busy}
                    >
                      {pendingBatch?.id === b.id && pendingBatch.action === 'void' ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Ban className="h-3 w-3" />
                      )}
                      Void
                    </button>
                  ) : null}
                </span>
                {listError?.batchId === b.id ? (
                  <p className="w-full text-[11px] font-medium text-rose-300" role="alert">
                    {listError.message}
                  </p>
                ) : null}
              </li>
            ))
          )}
        </ul>
      </div>
    </section>
  );
}