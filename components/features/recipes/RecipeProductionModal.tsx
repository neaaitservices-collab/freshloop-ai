'use client';

import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useRole } from '@/components/auth/RoleProvider';
import { notifyInventoryUpdated } from '@/lib/domains/inventory/inventoryMoveClient';
import type {
  KitchenRecipeDefinition,
  ProductionBatchExecutedSummary,
} from '@/lib/domains/manufacturing/types';
import type { RoleName } from '@/lib/utils/roles';
import { batchActionLabel } from '@/lib/domains/manufacturing/batchActionLabel';
import { formatBomIngredientNeedLine } from '@/lib/domains/manufacturing/bomPrepLine';
import {
  apQtyFromEpQty,
  normalizeYieldPct,
  resolveEffectiveYieldPct,
  trueEpUnitCost,
} from '@/lib/domains/manufacturing/yieldMath';
import {
  STANDARD_COST_FALLBACK_NOTE,
  computeScaledBatchCost,
  type StandardCostFallbackFlag,
} from '@/lib/domains/manufacturing/batchCost';
import { manufacturingPayloadKey } from '@/lib/domains/manufacturing/manufacturingPayload';
import {
  browserManufacturingOperationStore,
  claimManufacturingOperationId,
  manufacturingOperationStorageKey,
  purgeUnscopedManufacturingOperationKeys,
  settleManufacturingOperationId,
} from '@/lib/domains/manufacturing/operationAttempt';
import {
  DEFAULT_LABOR_RATE_NOTE,
  resolveLaborRate,
} from '@/lib/domains/manufacturing/resolveLaborRate';
import { departmentLabel } from '@/lib/domains/inventory/inventoryCatalog';
import { manufacturingCatalogIsReadOnly } from '@/lib/domains/manufacturing/fallbackRecipes';
import {
  canExecuteProductionBatch,
  canPostProductionBatch,
} from '@/lib/auth/staffCapabilities';
import { subscribeInventoryUpdated } from '@/lib/domains/inventory/inventoryEvents';
import { ModalBody, ModalFooter, ModalHeader, ModalShell, ScrollTable } from '@/components/ui/layout';
import {
  ChefHat,
  X,
  Loader2,
  AlertTriangle,
  Sliders,
  PackageCheck,
  Sparkles,
} from 'lucide-react';

export type {
  KitchenRecipeBOMIngredient,
  KitchenRecipeDefinition,
  ProductionBatchExecutedSummary,
} from '@/lib/domains/manufacturing/types';

function ingredientFallbackNote(
  flags: StandardCostFallbackFlag[],
  ingredientProductId: string
): string | null {
  const hit = flags.find(
    (flag) => flag.standardCostFallback && flag.ingredientProductId === ingredientProductId
  );
  return hit ? STANDARD_COST_FALLBACK_NOTE : null;
}

/** Refresh prep-location balances on BOM lines without resetting in-progress batch form state. */
function mergeKitchenStockIntoCatalog(
  previous: KitchenRecipeDefinition[],
  fresh: KitchenRecipeDefinition[]
): KitchenRecipeDefinition[] {
  if (previous.length === 0) return fresh;
  const freshById = new Map(fresh.map((recipe) => [recipe.recipeId, recipe]));
  return previous.map((recipe) => {
    const next = freshById.get(recipe.recipeId);
    if (!next) return recipe;
    const bomByIngredient = new Map(
      next.bom.map((ing) => [ing.ingredientProductId, ing] as const)
    );
    return {
      ...recipe,
      bom: recipe.bom.map((ing) => {
        const refreshed = bomByIngredient.get(ing.ingredientProductId);
        if (!refreshed) return ing;
        return {
          ...ing,
          availableKitchenStock: refreshed.availableKitchenStock,
          prepLocationName: refreshed.prepLocationName,
          prepOnHand: refreshed.prepOnHand,
          movingAvgUnitCost: refreshed.movingAvgUnitCost,
          movingAverageCost: refreshed.movingAverageCost,
          catalogStandardCost: refreshed.catalogStandardCost,
        };
      }),
    };
  });
}

function manufacturingRoleForApi(role: RoleName | undefined): string {
  if (!role) return 'KITCHEN_STAFF';
  if (role === 'DELI_CHEF' || role === 'PRODUCTION_STAFF') return role;
  if (role === 'ADMIN' || role === 'STORE_MANAGER') return role;
  return 'KITCHEN_STAFF';
}

interface RecipeProductionModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialRecipeId?: string;
  /** Dashboard catalog. Null keeps the client fetch when the page has no payload yet. */
  catalog: KitchenRecipeDefinition[] | null;
  onBatchProduced?: (summary: ProductionBatchExecutedSummary) => void;
  onBatchFailed?: (message: string) => void;
}


export const RecipeProductionModal: React.FC<RecipeProductionModalProps> = ({
  isOpen,
  onClose,
  initialRecipeId,
  catalog: catalogProp,
  onBatchProduced,
  onBatchFailed,
}) => {
  const { activeUser, loading: sessionLoading } = useRole();
  const staffRole = manufacturingRoleForApi(activeUser?.role);
  const roleSubject = activeUser
    ? { role: activeUser.role, extraRoles: activeUser.extraRoles ?? [] }
    : null;
  const canPostBatch = Boolean(
    roleSubject && canPostProductionBatch(activeUser?.role, roleSubject)
  );
  const canStartBatch = Boolean(
    roleSubject && canExecuteProductionBatch(activeUser?.role, roleSubject)
  );
  const startOnly = canStartBatch && !canPostBatch;
  const [catalog, setCatalog] = useState<KitchenRecipeDefinition[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogUnavailable, setCatalogUnavailable] = useState(false);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>('');
  const [batchOutputQty, setBatchOutputQty] = useState<number>(1);
  const [varianceEnabled, setVarianceEnabled] = useState<boolean>(false);
  const [customWeights, setCustomWeights] = useState<Record<string, number>>({});
  const [productionNotes, setProductionNotes] = useState('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const formSessionReadyRef = useRef(false);
  const batchFormTouchedRef = useRef(false);
  const wasOpenRef = useRef(false);
  const skipInventoryRefreshRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [completedBatch, setCompletedBatch] =
    useState<ProductionBatchExecutedSummary | null>(null);

  const loadCatalog = useCallback(async (mode: 'initial' | 'ingredients' = 'initial') => {
    if (mode === 'initial') setCatalogLoading(true);
    try {
      const res = await fetch('/api/manufacturing', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        fallback?: boolean;
        readOnly?: boolean;
        recipes?: KitchenRecipeDefinition[];
      } | null;
      const recipes = Array.isArray(json?.recipes) ? json.recipes : [];
      const flagged =
        json?.fallback === true ||
        json?.readOnly === true ||
        recipes.some((recipe) => recipe.fallback === true || recipe.readOnly === true);
      if (!res.ok || !json?.success || flagged) {
        setCatalog([]);
        setCatalogUnavailable(true);
        return;
      }
      setCatalogUnavailable(false);
      if (mode === 'ingredients') {
        setCatalog((prev) => mergeKitchenStockIntoCatalog(prev, recipes));
        return;
      }
      setCatalog(recipes);
    } catch {
      if (mode === 'ingredients') return;
      setCatalog([]);
      setCatalogUnavailable(true);
    } finally {
      if (mode === 'initial') setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      formSessionReadyRef.current = false;
      batchFormTouchedRef.current = false;
      skipInventoryRefreshRef.current = false;
      return;
    }
    const opening = !wasOpenRef.current;
    wasOpenRef.current = true;
    if (opening) {
      setCompletedBatch(null);
      setErrorMsg(null);
      setProductionNotes('');
    }
    if (catalogProp == null) {
      if (opening) void loadCatalog('initial');
      return;
    }
    setCatalogLoading(false);
    setCatalogUnavailable(manufacturingCatalogIsReadOnly(catalogProp));
    if (opening) {
      setCatalog(catalogProp);
      return;
    }
    setCatalog((prev) => mergeKitchenStockIntoCatalog(prev, catalogProp));
  }, [isOpen, catalogProp, loadCatalog]);

  useEffect(() => {
    if (!isOpen) return;
    return subscribeInventoryUpdated(() => {
      if (skipInventoryRefreshRef.current) {
        skipInventoryRefreshRef.current = false;
        return;
      }
      void loadCatalog('ingredients');
    });
  }, [isOpen, loadCatalog]);

  useEffect(() => {
    if (!isOpen || catalog.length === 0 || formSessionReadyRef.current) return;
    const found =
      catalog.find((r) => r.recipeId === initialRecipeId) ??
      catalog[0];
    if (!found) return;
    formSessionReadyRef.current = true;
    setSelectedRecipeId(found.recipeId);
    setBatchOutputQty(found.standardBatchYield);
    setCustomWeights({});
    setProductionNotes('');
  }, [isOpen, initialRecipeId, catalog]);

  const selectedRecipe = useMemo(
    () => catalog.find((r) => r.recipeId === selectedRecipeId) ?? catalog[0],
    [catalog, selectedRecipeId]
  );

  const scaleRatio =
    selectedRecipe && selectedRecipe.standardBatchYield > 0
      ? batchOutputQty / selectedRecipe.standardBatchYield
      : 1;

  // Dynamic BOM breakdown & real-time Moving Average Cost batch calculation
  const computedBomRows = useMemo(() => {
    if (!selectedRecipe) return [];
    return selectedRecipe.bom.map((ing) => {
      const scaledStandardQty = Number(
        (ing.standardQtyPerBatch * scaleRatio).toFixed(2)
      );
      const effectiveYieldPct = resolveEffectiveYieldPct({
        catalogYieldPct: ing.catalogYieldPct,
        lineYieldPctOverride: ing.yieldPctOverride,
      });
      const scaledApQty = apQtyFromEpQty(scaledStandardQty, effectiveYieldPct);
      const customVal = customWeights[ing.ingredientProductId];
      const hasCustomWeight =
        varianceEnabled && ing.allowVariance && customVal !== undefined;
      const actualQty = hasCustomWeight ? customVal : scaledApQty;
      const varianceDelta = Number((actualQty - scaledApQty).toFixed(2));
      const lineCost = Number(
        (actualQty * ing.movingAvgUnitCost).toFixed(2)
      );
      const needLine = formatBomIngredientNeedLine({
        neededQty: scaledStandardQty,
        unit: ing.unit,
        locationName: ing.prepLocationName,
        onHand: ing.prepOnHand,
        unitCost: ing.movingAvgUnitCost,
        epQty: scaledStandardQty,
        effectiveYieldPct,
      });

      return {
        ...ing,
        scaledStandardQty,
        scaledApQty,
        actualQty,
        varianceDelta,
        lineCost,
        needLine,
        effectiveYieldPct,
        catalogYieldPct: normalizeYieldPct(ing.catalogYieldPct),
        trueEpCost: trueEpUnitCost(ing.movingAvgUnitCost, effectiveYieldPct),
      };
    });
  }, [selectedRecipe, scaleRatio, varianceEnabled, customWeights]);

  const resolvedLabor = useMemo(() => {
    const recipeRate = selectedRecipe?.recipeLaborRate;
    const recipeRateIsExplicit = recipeRate != null && recipeRate > 0;
    return resolveLaborRate({
      staffHourlyRate: activeUser?.hourlyRate ?? null,
      recipeLaborRate: recipeRateIsExplicit ? recipeRate : null,
      storeDefaultLaborRate: recipeRateIsExplicit ? null : (selectedRecipe?.laborRatePerHour ?? null),
    });
  }, [activeUser?.hourlyRate, selectedRecipe?.recipeLaborRate, selectedRecipe?.laborRatePerHour]);

  const batchCost = useMemo(() => {
    const ingredientCost = computedBomRows.reduce((sum, r) => sum + r.lineCost, 0);
    return computeScaledBatchCost({
      ingredientCost,
      laborHours: selectedRecipe?.laborHours ?? 0,
      laborRatePerHour: resolvedLabor.ratePerHour,
      packagingCostPerUnit: selectedRecipe?.packagingCostPerUnit ?? 0,
      standardYield: selectedRecipe?.standardBatchYield ?? batchOutputQty,
      actualBatchOutput: batchOutputQty,
      laborRateIsDefault: resolvedLabor.isDefault,
      ingredients: computedBomRows.map((row) => ({
        ingredientProductId: row.ingredientProductId,
        name: row.name,
        movingAverageCost: row.movingAverageCost ?? null,
        standardCost:
          row.catalogStandardCost === undefined ? row.movingAvgUnitCost : row.catalogStandardCost,
      })),
    });
  }, [computedBomRows, selectedRecipe, batchOutputQty, resolvedLabor]);

  const totalBatchCost = batchCost.totalBatchCost;
  const unitOutputCost = batchCost.unitCost;

  const projectedMarginPct = selectedRecipe
    ? batchCost.grossMarginPct(selectedRecipe.targetRetailPrice)
    : 0;

  const markBatchFormTouched = useCallback(() => {
    batchFormTouchedRef.current = true;
  }, []);

  const handleRecipeChange = (newRecipeId: string) => {
    const found = catalog.find((r) => r.recipeId === newRecipeId);
    setSelectedRecipeId(newRecipeId);
    if (found) {
      setBatchOutputQty(found.standardBatchYield);
    }
    setCustomWeights({});
    setProductionNotes('');
    batchFormTouchedRef.current = false;
    setCompletedBatch(null);
    setErrorMsg(null);
  };

  const handleExecuteProduction = async () => {
    if (!selectedRecipe || submitting) return;
    const staffId = activeUser?.id?.trim() ?? '';
    if (sessionLoading || !staffId) {
      const msg = sessionLoading
        ? 'Wait for your sign-in to finish, then run the batch again.'
        : 'Sign in again before running this batch.';
      setErrorMsg(msg);
      onBatchFailed?.(msg);
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);

    const ingredientOverrides = varianceEnabled
      ? computedBomRows
          .filter((r) => r.allowVariance)
          .map((r) => ({
            ingredient_product_id: r.ingredientProductId,
            actual_qty_used: r.actualQty,
          }))
      : undefined;

    const trimmedNotes = productionNotes.trim();
    const requestBody = {
      recipe_id: selectedRecipe.recipeId,
      batch_output: batchOutputQty,
      enforce_stock_check: true as const,
      ingredient_overrides: ingredientOverrides,
      ...(trimmedNotes ? { notes: trimmedNotes } : {}),
    };
    const payloadKey = manufacturingPayloadKey(requestBody);
    const operationStore = browserManufacturingOperationStore();
    purgeUnscopedManufacturingOperationKeys(operationStore.keys(), (key) =>
      operationStore.delete(key)
    );
    const storageKey = manufacturingOperationStorageKey(staffId, payloadKey);
    if (!storageKey) {
      const msg = 'Sign in again before running this batch.';
      setErrorMsg(msg);
      onBatchFailed?.(msg);
      setSubmitting(false);
      return;
    }
    const operationId = claimManufacturingOperationId(operationStore, storageKey, () =>
      crypto.randomUUID()
    );

    try {
      if (startOnly) {
        const startRes = await fetch('/api/manufacturing/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'start',
            operation_id: operationId,
            recipe_id: selectedRecipe.recipeId,
          }),
        });
        const startJson = (await startRes.json().catch(() => null)) as {
          success?: boolean;
          error?: string;
          message?: string;
        } | null;
        if (startRes.status === 403) {
          const msg =
            startJson?.error ||
            startJson?.message ||
            'Access denied: your role cannot start a production batch.';
          setErrorMsg(msg);
          onBatchFailed?.(msg);
          return;
        }
        if (!startRes.ok || startJson?.success === false) {
          const msg = startJson?.error || startJson?.message || 'The batch could not be started.';
          setErrorMsg(msg);
          onBatchFailed?.(msg);
          return;
        }

        const confirmRes = await fetch('/api/manufacturing/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'confirm',
            operation_id: operationId,
            recipe_id: selectedRecipe.recipeId,
            batch_output: batchOutputQty,
            ingredient_overrides: ingredientOverrides,
            ...(trimmedNotes ? { notes: trimmedNotes } : {}),
          }),
        });
        const confirmJson = (await confirmRes.json().catch(() => null)) as {
          success?: boolean;
          error?: string;
          message?: string;
        } | null;
        if (confirmRes.status === 403) {
          const msg =
            confirmJson?.error ||
            confirmJson?.message ||
            'Access denied: your role cannot confirm a production batch.';
          setErrorMsg(msg);
          onBatchFailed?.(msg);
          return;
        }
        if (!confirmRes.ok || confirmJson?.success === false) {
          const msg =
            confirmJson?.error || confirmJson?.message || 'The batch could not be confirmed.';
          setErrorMsg(msg);
          onBatchFailed?.(msg);
          return;
        }
        settleManufacturingOperationId(operationStore, storageKey);
        onClose();
        return;
      }

      const res = await fetch('/api/manufacturing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation_id: operationId,
          ...requestBody,
        }),
      });

      const json = await res.json();

      if (json.code === 'MANUFACTURING_OPERATION_CONFLICT') {
        settleManufacturingOperationId(operationStore, storageKey);
      }

      if (res.status === 403) {
        const msg =
          json.error ||
          json.message ||
          'Access denied: only production staff can run a BOM batch.';
        setErrorMsg(msg);
        onBatchFailed?.(msg);
        return;
      }

      if (!res.ok || json.success === false) {
        const msg = json.error || json.message || 'The batch failed on the server.';
        setErrorMsg(msg);
        onBatchFailed?.(msg);
        return;
      }

      const summary: ProductionBatchExecutedSummary = {
        recipeId: selectedRecipe.recipeId,
        recipeName: selectedRecipe.recipeName,
        outputProductId: selectedRecipe.outputProductId,
        outputProductName: selectedRecipe.outputProductName,
        batchOutputQty,
        totalBatchCost,
        unitOutputCost,
        ingredientsUsed: computedBomRows.map((r) => ({
          ingredientProductId: r.ingredientProductId,
          name: r.name,
          actualQtyUsed: r.actualQty,
          unit: r.unit,
        })),
      };

      settleManufacturingOperationId(operationStore, storageKey);
      onBatchProduced?.(summary);
      skipInventoryRefreshRef.current = true;
      notifyInventoryUpdated();
      onClose();
    } catch {
      const msg =
        'Could not reach the server. Check the connection and try again.';
      setErrorMsg(msg);
      onBatchFailed?.(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      open={isOpen}
      onClose={onClose}
      width="lg"
      panelClassName="max-w-3xl rounded-3xl border-slate-800 bg-slate-900"
    >
        <ModalHeader className="border-slate-800 bg-slate-950/75 px-5 py-4 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-400">
              <ChefHat className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-black text-base sm:text-lg text-white">
                  Production manufacturing and BOM
                </h3>
                <span className="text-xs font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-500/30">
                  RBAC: Production only
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {activeUser?.name ?? 'Staff'} · {staffRole} —{' '}
                {startOnly
                  ? 'starts and confirms a batch, then leaves it unposted for a chef, manager, or admin'
                  : (
                    <>
                      deducts <code className="text-amber-300">Production prep</code> and posts the
                      finished item to the ledger
                    </>
                  )}
                {catalogLoading ? ' · updating stock…' : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-11 min-w-11 cursor-pointer rounded-xl p-2 text-zinc-400 transition-all hover:bg-zinc-800 hover:text-white"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        </ModalHeader>

        <ModalBody className="space-y-5 p-5 text-xs text-zinc-200 sm:p-6">
          {errorMsg && (
            <div className="p-4 rounded-2xl bg-rose-950/80 border border-rose-500/50 text-rose-200 flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
              <div>
                <p className="font-bold text-rose-300">RBAC safeguard</p>
                <p>{errorMsg}</p>
              </div>
            </div>
          )}

          {catalogUnavailable ? (
            <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
              <p className="text-sm font-bold text-slate-100">Recipes unavailable, retry</p>
              <button
                type="button"
                onClick={() => void loadCatalog('initial')}
                className="inline-flex min-h-11 items-center rounded-xl bg-slate-800 px-4 text-sm font-bold text-white hover:bg-slate-700"
              >
                Retry
              </button>
            </div>
          ) : catalogLoading && !selectedRecipe ? (
            <p className="text-sm text-slate-300">Loading recipes…</p>
          ) : !selectedRecipe ? (
            <p className="text-sm text-slate-300">No saved recipes to run.</p>
          ) : !completedBatch ? (
            <>
              {/* Recipe Selector + Batch Output + RBAC Role Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                <div className="sm:col-span-6">
                  <label className="font-bold text-zinc-400 uppercase text-xs tracking-wider block mb-1.5">
                    Rescue recipe (BOM)
                  </label>
                  <select
                    value={selectedRecipeId}
                    onChange={(e) => handleRecipeChange(e.target.value)}
                    aria-label="Rescue recipe (BOM)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-bold text-white focus:outline-none focus:border-amber-500/60"
                  >
                    {catalog.map((rec) => (
                      <option key={rec.recipeId} value={rec.recipeId}>
                        {rec.recipeName} ({rec.standardBatchYield} {rec.outputUnit}
                        {rec.outputDepartment ? ` · ${departmentLabel(rec.outputDepartment)}` : ''})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-6">
                  <label className="font-bold text-zinc-400 uppercase text-xs tracking-wider block mb-1.5">
                    Portions produced
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={batchOutputQty}
                    aria-label="Portions produced"
                    onChange={(e) => {
                      markBatchFormTouched();
                      setBatchOutputQty(Math.max(1, Number(e.target.value) || 1));
                    }}
                    className="min-h-12 w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs font-mono font-bold text-emerald-400 focus:border-emerald-500/60 focus:outline-none"
                  />
                </div>
              </div>

              {/* ============================================================ */}
              {/* TOGGLE DE VARIANZA (Real Weight Used vs Standard BOM)        */}
              {/* ============================================================ */}
              <div
                className={`p-4 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  varianceEnabled
                    ? 'bg-amber-950/40 border-amber-500/60 shadow-lg shadow-amber-500/10'
                    : 'bg-zinc-950/80 border-zinc-800'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 mt-0.5">
                    <Sliders className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-extrabold text-sm text-white">
                        Actual weight used
                      </h4>
                      {varianceEnabled && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-400 text-zinc-950 text-xs font-black uppercase">
                          Manual adjustment on
                        </span>
                      )}
                    </div>
                    <p className="text-zinc-400 text-xs mt-0.5">
                      Cooks can enter the real kg or lb used (for trim or cleaning loss) when it differs from the standard BOM.
                    </p>
                  </div>
                </div>

                {/* Toggle Switch Button */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={varianceEnabled}
                  onClick={() => {
                    markBatchFormTouched();
                    setVarianceEnabled((v) => !v);
                  }}
                  className={`relative inline-flex h-7 w-14 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    varianceEnabled ? 'bg-amber-400' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-zinc-950 shadow ring-0 transition duration-200 ease-in-out ${
                      varianceEnabled ? 'translate-x-7' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <ul className="space-y-2 sm:hidden">
                {computedBomRows.map((row) => (
                  <li key={row.ingredientProductId} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3">
                    <p className="text-sm font-bold text-white">{row.name}</p>
                    <p className="mt-1 text-xs text-zinc-300">{row.needLine}</p>
                    <p className="mt-1 text-xs text-zinc-400">
                      Catalog yield: {row.catalogYieldPct}%
                      {row.yieldPctOverride != null ? ` · Override ${row.yieldPctOverride}%` : ''}
                      {` · True EP Cost $${row.trueEpCost.toFixed(4)}`}
                    </p>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="font-bold text-zinc-400">Standard</dt>
                        <dd className="font-mono text-zinc-100">{row.scaledStandardQty} {row.unit}</dd>
                      </div>
                      <div>
                        <dt className="font-bold text-zinc-400">Actual weight</dt>
                        <dd>
                          {varianceEnabled && row.allowVariance ? (
                            <input
                              type="number"
                              min={0.1}
                              step={0.25}
                              value={row.actualQty}
                              aria-label={`Actual weight for ${row.name}`}
                              onChange={(e) => {
                                markBatchFormTouched();
                                setCustomWeights((prev) => ({
                                  ...prev,
                                  [row.ingredientProductId]: Math.max(0, Number(e.target.value) || 0),
                                }));
                              }}
                              className="mt-1 min-h-11 w-full rounded-lg border border-amber-400/70 bg-zinc-950 px-2.5 py-2 text-right font-mono font-bold text-amber-200 focus:outline-none"
                            />
                          ) : (
                            <span className="font-mono font-bold text-white">
                              {row.actualQty} {row.unit}
                            </span>
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-bold text-zinc-400">Variance</dt>
                        <dd className="font-mono text-zinc-100">
                          {row.varianceDelta > 0 ? '+' : ''}
                          {row.varianceDelta} {row.unit}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-bold text-zinc-400">Cost</dt>
                        <dd className="font-mono font-bold text-white">
                          ${row.lineCost.toFixed(2)}
                          {ingredientFallbackNote(batchCost.standardCostFallbacks, row.ingredientProductId) ? (
                            <span className="mt-1 block text-xs font-bold text-amber-300">
                              {STANDARD_COST_FALLBACK_NOTE}
                            </span>
                          ) : null}
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>

              {/* BOM Ingredients Table */}
              <ScrollTable className="hidden overflow-hidden rounded-2xl border border-zinc-800 sm:block">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="bg-zinc-950 text-xs font-bold uppercase tracking-wider text-zinc-300 border-b border-zinc-800">
                      <th className="py-3 px-4">Ingredient (production prep)</th>
                      <th className="py-3 px-3 text-right">Standard BOM</th>
                      <th className="py-3 px-3 text-right">
                        Actual weight used (kg/lb)
                      </th>
                      <th className="py-3 px-3 text-right">Variance</th>
                      <th className="py-3 px-4 text-right">MAC cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80 text-xs">
                    {computedBomRows.map((row) => (
                      <tr key={row.ingredientProductId} className="bg-zinc-900/50">
                        <td className="py-3 px-4">
                          <div className="font-bold text-white">{row.name}</div>
                          <div className="text-xs text-zinc-300 font-mono">{row.needLine}</div>
                          <div className="text-xs text-zinc-400">
                            Catalog yield: {row.catalogYieldPct}%
                            {row.yieldPctOverride != null ? ` · Override ${row.yieldPctOverride}%` : ''}
                            {` · True EP Cost $${row.trueEpCost.toFixed(4)}`}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono text-zinc-300">
                          {row.scaledStandardQty} {row.unit}
                        </td>

                        <td className="py-3 px-3 text-right">
                          {varianceEnabled && row.allowVariance ? (
                            <input
                              type="number"
                              min={0.1}
                              step={0.25}
                              value={row.actualQty}
                              aria-label={`Actual weight for ${row.name}`}
                              onChange={(e) => {
                                markBatchFormTouched();
                                setCustomWeights((prev) => ({
                                  ...prev,
                                  [row.ingredientProductId]: Math.max(
                                    0,
                                    Number(e.target.value) || 0
                                  ),
                                }));
                              }}
                              className="w-24 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-amber-400/70 text-right font-mono font-bold text-amber-300 focus:outline-none"
                            />
                          ) : (
                            <span className="font-mono font-bold text-white">
                              {row.actualQty} {row.unit}
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          {row.varianceDelta === 0 ? (
                            <span className="text-zinc-500">0.00</span>
                          ) : (
                            <span
                              className={
                                row.varianceDelta > 0
                                  ? 'text-amber-400 font-bold'
                                  : 'text-emerald-400 font-bold'
                              }
                            >
                              {row.varianceDelta > 0 ? '+' : ''}
                              {row.varianceDelta} {row.unit}
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right font-mono font-bold text-white">
                          ${row.lineCost.toFixed(2)}
                          {ingredientFallbackNote(batchCost.standardCostFallbacks, row.ingredientProductId) ? (
                            <div className="mt-1 text-xs font-bold text-amber-300">
                              {STANDARD_COST_FALLBACK_NOTE}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollTable>

              <div>
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Batch notes (optional)
                </label>
                <textarea
                  value={productionNotes}
                  aria-label="Batch notes (optional)"
                  onChange={(e) => {
                    markBatchFormTouched();
                    setProductionNotes(e.target.value);
                  }}
                  rows={2}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs text-zinc-100 focus:border-amber-500/60 focus:outline-none"
                  placeholder="Prep or quality notes for this batch"
                />
              </div>

              <div className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-950 p-4">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <span className="text-xs text-zinc-500 uppercase font-bold block">
                      Ingredients
                    </span>
                    <strong className="font-mono text-base font-black tabular-nums text-white">
                      ${batchCost.ingredientCost.toFixed(2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-zinc-500 uppercase font-bold block">
                      Labor
                    </span>
                    <strong className="font-mono text-base font-black tabular-nums text-white">
                      ${batchCost.laborCost.toFixed(2)}
                    </strong>
                    {batchCost.laborRateIsDefault ? (
                      <span className="mt-1 block text-xs font-bold text-amber-300">
                        {DEFAULT_LABOR_RATE_NOTE}
                      </span>
                    ) : null}
                  </div>
                  <div>
                    <span className="text-xs text-zinc-500 uppercase font-bold block">
                      Packaging
                    </span>
                    <strong className="font-mono text-base font-black tabular-nums text-white">
                      ${batchCost.packagingCost.toFixed(2)}
                    </strong>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <span className="text-xs text-zinc-500 uppercase font-bold block">
                      Total batch cost
                    </span>
                    <strong className="font-mono text-base font-black tabular-nums text-white">
                      ${batchCost.totalBatchCost.toFixed(2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-zinc-500 uppercase font-bold block">
                      Unit output cost
                    </span>
                    <strong className="font-mono text-base font-black tabular-nums text-amber-300">
                      ${batchCost.unitCost.toFixed(2)} / {selectedRecipe.outputUnit}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-zinc-500 uppercase font-bold block">
                      Suggested deli price
                    </span>
                    <strong className="font-mono text-base font-black tabular-nums text-emerald-400">
                      ${selectedRecipe.targetRetailPrice.toFixed(2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-zinc-500 uppercase font-bold block">
                      Gross margin
                    </span>
                    <strong className="font-mono text-base font-black tabular-nums text-emerald-400">
                      {projectedMarginPct}%
                    </strong>
                  </div>
                </div>
              </div>
            </>
          ) : (
            /* Completed Batch Confirmation View */
            <div className="py-8 px-4 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-400 flex items-center justify-center mx-auto shadow-lg">
                <PackageCheck className="w-9 h-9" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-400/90">
                  Confirm batch
                </p>
                <h4 className="text-lg font-black text-white">
                  Production batch posted to production stock
                </h4>
                <p className="text-xs text-zinc-400 max-w-lg mx-auto">
                  BOM inputs were deducted from prep and{' '}
                  <strong className="text-emerald-400">
                    +{completedBatch.batchOutputQty} units
                  </strong>{' '}
                  of <strong className="text-white">{completedBatch.outputProductName}</strong> were credited to Production stock at a unit cost of{' '}
                  <strong className="text-amber-300">
                    ${completedBatch.unitOutputCost.toFixed(2)}
                  </strong>.
                </p>
              </div>
            </div>
          )}
        </ModalBody>

        <ModalFooter className="flex flex-col-reverse gap-2 border-zinc-800 bg-zinc-950/90 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl px-4 py-2 text-xs font-bold text-zinc-300 hover:text-white cursor-pointer sm:w-auto"
          >
            {completedBatch ? 'Close' : 'Cancel'}
          </button>

          {!catalogUnavailable && selectedRecipe && !completedBatch ? (
            <button
              type="button"
              onClick={handleExecuteProduction}
              disabled={submitting}
              aria-label={startOnly ? 'Start batch' : 'Execute batch'}
              className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-400 px-6 py-3 text-sm font-black text-slate-950 shadow-lg shadow-amber-500/20 transition-all hover:bg-amber-300 active:scale-95 sm:w-auto"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{startOnly ? 'Starting batch…' : 'Sending batch…'}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 fill-slate-950" />
                  <span>
                    {startOnly
                      ? 'Start batch'
                      : `Execute batch · ${batchActionLabel(batchOutputQty, selectedRecipe.outputUnit)}`}
                  </span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCompletedBatch(null)}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl px-5 py-2.5 text-sm font-black bg-amber-400 hover:bg-amber-300 text-zinc-950 cursor-pointer sm:w-auto"
            >
              Make another batch
            </button>
          )}
        </ModalFooter>
    </ModalShell>
  );
};
