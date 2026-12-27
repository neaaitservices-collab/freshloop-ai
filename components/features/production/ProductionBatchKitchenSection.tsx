'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Package, PlayCircle, CheckCircle2, Send, Ban } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import {
  canCancelUnpostedProductionBatchSubject,
  canPostProductionBatchSubject,
  canVoidPostedProductionBatchSubject,
} from '@/lib/auth/productionBatchAccess';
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
  recentBatchesOnly?: boolean;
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
  recentBatchesOnly = false,
  className,
}: ProductionBatchKitchenSectionProps) {
  const { activeUser } = useRole();
  const subject = activeUser
    ? { role: activeUser.role, extraRoles: activeUser.extraRoles ?? [] }
    : null;
  const canPostBatch = canPostProductionBatchSubject(subject);
  const canCancelUnposted = canCancelUnpostedProductionBatchSubject(subject);
  const canVoidPosted = canVoidPostedProductionBatchSubject(subject);
  const canActOnRecentBatches = canPostBatch || canCancelUnposted || canVoidPosted;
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
  const [confirmAction, setConfirmAction] = useState<{
    batchId: string;
    kind: 'cancel' | 'void';
  } | null>(null);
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
    void loadBatches();
  }, [loadBatches]);

  const resetFlow = () => {
    setSelectedRecipeId('');
    setBatchOutput(4);
    setOperationId(null);
    setPhase('idle');
    setError(null);
  };

  const postJson = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/manufacturing/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) {
      throw new Error(json?.error ?? 'Batch action failed.');
    }
  };

  const handleStart = async () => {
    if (!selectedRecipeId || loading) return;
    setLoading(true);
    setError(null);
    try {
      const op = crypto.randomUUID();
      await postJson({
        action: 'start',
        operation_id: op,
        recipe_id: selectedRecipeId,
      });
      setOperationId(op);
      setPhase('draft');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start batch');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!operationId || !selectedRecipeId || loading) return;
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
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm batch');
    } finally {
      setLoading(false);
    }
  };

  const handlePost = async () => {
    if (!canPostBatch || !operationId || !selectedRecipeId || batchActionLock.current) return;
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
    if (batchActionLock.current) return;
    if (!canActOnRecentBatches) return;
    if (action === 'post' && !canPostBatch) return;
    if (action === 'void') {
      const row = batches.find((batch) => batch.id === batchId);
      const posted = row?.status === 'posted';
      if (posted && !canVoidPosted) return;
      if (!posted && !canCancelUnposted) return;
    }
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
      await loadBatches();
    } catch (e) {
      setListError({ batchId, message: e instanceof Error ? e.message : fallback });
    } finally {
      batchActionLock.current = false;
      setPendingBatch(null);
    }
  };

  const recentBatchesList =
    batches.length === 0 ? (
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
            <span className="flex flex-wrap items-center gap-2">
              {b.status === 'confirmed' ? (
                <>
                  {canPostBatch ? (
                    <button
                      type="button"
                      className="inline-flex min-h-11 items-center gap-1 rounded border border-sky-800/60 bg-sky-950/40 px-3 py-2 text-xs font-bold text-sky-200 hover:bg-sky-900/50 disabled:opacity-50"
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
                  ) : null}
                  {canCancelUnposted ? (
                    confirmAction?.batchId === b.id && confirmAction.kind === 'cancel' ? (
                      <>
                        <span className="text-xs font-bold text-slate-300">Cancel batch?</span>
                        <button
                          type="button"
                          className="inline-flex min-h-11 items-center gap-1 rounded border border-slate-600 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                          onClick={() => {
                            void runBatchAction(b.id, 'void', 'Could not cancel batch');
                            setConfirmAction(null);
                          }}
                          disabled={busy}
                        >
                          {pendingBatch?.id === b.id && pendingBatch.action === 'void' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Ban className="h-3 w-3" />
                          )}
                          Confirm cancel
                        </button>
                        <button
                          type="button"
                          className="inline-flex min-h-11 items-center rounded border border-slate-700 px-3 py-2 text-xs font-bold text-slate-400 hover:bg-slate-800 disabled:opacity-50"
                          onClick={() => setConfirmAction(null)}
                          disabled={busy}
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="inline-flex min-h-11 items-center gap-1 rounded border border-slate-600 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                        onClick={() => setConfirmAction({ batchId: b.id, kind: 'cancel' })}
                        disabled={busy}
                      >
                        <Ban className="h-3 w-3" />
                        Cancel
                      </button>
                    )
                  ) : null}
                </>
              ) : null}
              {b.status === 'posted' && canVoidPosted ? (
                confirmAction?.batchId === b.id && confirmAction.kind === 'void' ? (
                  <>
                    <span className="text-xs font-bold text-rose-200">Void posted batch?</span>
                    <button
                      type="button"
                      className="inline-flex min-h-11 items-center gap-1 rounded border border-rose-800/60 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-950/40 disabled:opacity-50"
                      onClick={() => {
                        void runBatchAction(b.id, 'void', 'Could not void batch');
                        setConfirmAction(null);
                      }}
                      disabled={busy}
                    >
                      {pendingBatch?.id === b.id && pendingBatch.action === 'void' ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Ban className="h-3 w-3" />
                      )}
                      Confirm void
                    </button>
                    <button
                      type="button"
                      className="inline-flex min-h-11 items-center rounded border border-slate-700 px-3 py-2 text-xs font-bold text-slate-400 hover:bg-slate-800 disabled:opacity-50"
                      onClick={() => setConfirmAction(null)}
                      disabled={busy}
                    >
                      Keep
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center gap-1 rounded border border-rose-800/60 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-950/40 disabled:opacity-50"
                    onClick={() => setConfirmAction({ batchId: b.id, kind: 'void' })}
                    disabled={busy}
                  >
                    <Ban className="h-3 w-3" />
                    Void
                  </button>
                )
              ) : null}
            </span>
            {listError?.batchId === b.id ? (
              <p className="w-full text-[11px] font-medium text-rose-300" role="alert">
                {listError.message}
              </p>
            ) : null}
          </li>
        ))
    );

  const recentBatchesBlock = (
    <div className={cn('border-t border-slate-800 pt-3', !recentBatchesOnly && 'mt-4')}>
      <h3 className="mb-2 text-xs font-bold uppercase text-slate-500">Recent batches</h3>
      <ul className="space-y-2 text-xs">{recentBatchesList}</ul>
    </div>
  );

  if (recentBatchesOnly) {
    if (!canActOnRecentBatches) return null;
    return (
      <section className={cn('rounded-xl border border-slate-800 bg-slate-900/40 p-4', className)}>
        {error ? (
          <p className="text-sm font-semibold text-rose-300" role="alert">
            {error}
          </p>
        ) : null}
        {recentBatchesBlock}
      </section>
    );
  }

  if (!canExecuteBom) return null;

  return (
    <section className={cn('rounded-xl border border-slate-800 bg-slate-900/40 p-4', className)}>
      <h2 className="text-sm font-black text-white">Batch kitchen</h2>
      <p className="mt-1 text-xs text-slate-500">Start on the floor, confirm quantities, then post to stock.</p>
      {error ? (
        <p className="mt-2 text-sm font-semibold text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <label className="text-xs font-bold text-slate-400">
            Recipe
            <select
              className="mt-1.5 w-full min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm"
              value={selectedRecipeId}
              disabled={phase !== 'idle' || busy}
              onChange={(e) => setSelectedRecipeId(e.target.value)}
            >
              <option value="">Select recipe</option>
              {recipes.map((recipe) => (
                <option key={recipe.recipeId} value={recipe.recipeId}>
                  {recipe.recipeName}
                </option>
              ))}
            </select>
          </label>
          <label className="mt-3 block text-xs font-bold text-slate-400">
            Output (cases)
            <input
              type="number"
              min={1}
              className="mt-1.5 w-full min-h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 font-mono text-sm"
              value={batchOutput}
              disabled={phase === 'idle' || busy}
              onChange={(e) => setBatchOutput(Number(e.target.value))}
            />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            {phase === 'idle' && selectedRecipeId && canExecuteBom ? (
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                onClick={() => void handleStart()}
                disabled={busy}
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
                Start batch
              </button>
            ) : null}
            {phase === 'draft' && canExecuteBom ? (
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
            {phase === 'confirmed' && canPostBatch ? (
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

      {recentBatchesBlock}
    </section>
  );
}