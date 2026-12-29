'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChefHat, Plus, Trash2, X, AlertCircle, CheckCircle2, Loader2, Scale } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { ModalBody, ModalFooter, ModalHeader, ModalShell } from '@/components/ui/layout';
import { useOptionalRole } from '@/components/auth/RoleProvider';
import { useDepartmentOptions } from '@/hooks/use-department-options';
import { isAdmin } from '@/lib/utils/roles';
import { isBuiltInDepartmentCode } from '@/lib/domains/catalog/departmentDeleteRules';
import { computeRecipeBatchCost } from '@/lib/domains/manufacturing/batchCost';
import {
  inferDepartmentFromRecipeCategory,
  normalizeRecipeDepartment,
  suggestRecipeRetailPrices,
} from '@/lib/domains/manufacturing/recipeDepartmentPricing';
import {
  formatBomIngredientOptionLabel,
  ingredientLineQuantityIssues,
  mergeAndPreselectBomIngredients,
  type BomIngredientOption,
  type IngredientLineIssue,
} from '@/lib/domains/manufacturing/bomIngredientOptions';
import { sellableUnitsPerCase } from '@/lib/domains/receiving/yieldPricing';
import {
  apLineCostFromEpQty,
  apQtyFromEpQty,
  normalizeYieldPct,
  resolveEffectiveYieldPct,
  trueEpUnitCost,
} from '@/lib/domains/manufacturing/yieldMath';

function readIngredientOptions(value: unknown): BomIngredientOption[] | null {
  if (!Array.isArray(value)) return null;
  const options: BomIngredientOption[] = [];
  for (const entry of value) {
    if (!isBomIngredientOption(entry)) return null;
    options.push(entry);
  }
  return options;
}

function isBomIngredientOption(value: unknown): value is BomIngredientOption {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as {
    id?: unknown;
    name?: unknown;
    department?: unknown;
    unitType?: unknown;
    standardCost?: unknown;
    retailPrice?: unknown;
    prepOnHand?: unknown;
    prepLocationName?: unknown;
    inPrepStock?: unknown;
    zeroPrep?: unknown;
    inactive?: unknown;
    filtered?: unknown;
    yieldPct?: unknown;
  };
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.department === 'string' &&
    typeof row.unitType === 'string' &&
    (row.standardCost === null || typeof row.standardCost === 'number') &&
    (row.retailPrice === null || typeof row.retailPrice === 'number') &&
    typeof row.prepOnHand === 'number' &&
    typeof row.prepLocationName === 'string' &&
    typeof row.inPrepStock === 'boolean' &&
    typeof row.zeroPrep === 'boolean' &&
    typeof row.inactive === 'boolean' &&
    typeof row.filtered === 'boolean' &&
    (row.yieldPct === undefined || typeof row.yieldPct === 'number')
  );
}

interface IngredientLine {
  productId: string;
  quantity: number | '';
  unit: string;
  yieldPctOverride: number | null;
}

type DbRecipePayload = {
  id: string;
  name: string;
  category?: string | null;
  yieldPortions?: number;
  targetRetailPrice?: number;
  instructions?: string | null;
  laborHours?: number | null;
  laborRate?: number | null;
  packagingCostPerUnit?: number | null;
  outputProduct?: {
    unitType?: string;
    department?: string;
    receivePackSize?: number | null;
    splitFactor?: number | null;
  };
  bomLines?: Array<{
    ingredientProductId: string;
    quantityRequired: number;
    unit?: string;
    yieldPctOverride?: number | null;
    ingredientProduct?: { unitType?: string; yieldPct?: number | null };
  }>;
};

interface ManualRecipeCreatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** When set, modal loads this recipe and PATCHes on save. */
  editRecipeId?: string | null;
  onRecipeCreated?: (newRecipe: Record<string, unknown>) => void;
  onRecipeUpdated?: (recipe: Record<string, unknown>) => void;
}

export function ManualRecipeCreatorModal({
  isOpen,
  onClose,
  editRecipeId = null,
  onRecipeCreated,
  onRecipeUpdated,
}: ManualRecipeCreatorModalProps) {
  const departmentOptions = useDepartmentOptions().filter((row) => isBuiltInDepartmentCode(row.code));
  const activeUser = useOptionalRole()?.activeUser ?? null;
  const canOverrideRecipePrice = Boolean(activeUser && isAdmin(activeUser.role));
  const [recipeName, setRecipeName] = useState('');
  const [category, setCategory] = useState('Salad / Panzanella');
  const [department, setDepartment] = useState('DELI_KITCHEN');
  const [departmentTouched, setDepartmentTouched] = useState(false);
  const [yieldPortions, setYieldPortions] = useState<number | ''>(10);
  const [packSize, setPackSize] = useState<number | ''>(10);
  const [splitFactor, setSplitFactor] = useState<number | ''>(1);
  const [outputUnit, setOutputUnit] = useState('TUB');
  const [targetRetailPrice, setTargetRetailPrice] = useState<number | ''>(7.99);
  const [instructions, setInstructions] = useState('');
  const [laborHours, setLaborHours] = useState<number | ''>(0.5);
  const [laborRate, setLaborRate] = useState<number | ''>(17.6);
  const [packagingCostPerUnit, setPackagingCostPerUnit] = useState<number | ''>(1);
  const [lines, setLines] = useState<IngredientLine[]>([
    { productId: '', quantity: 1, unit: 'LBS', yieldPctOverride: null },
  ]);
  const linesRef = useRef(lines);
  linesRef.current = lines;

  const [products, setProducts] = useState<BomIngredientOption[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [recipeReady, setRecipeReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [quantityIssues, setQuantityIssues] = useState<readonly IngredientLineIssue[]>([]);

  const isEditMode = Boolean(editRecipeId);

  useEffect(() => {
    if (!isOpen) {
      setRecipeReady(false);
      return;
    }

    let cancelled = false;
    setErrorMsg(null);
    setQuantityIssues([]);
    setRecipeReady(false);
    setProducts([]);
    setLoadingProducts(true);

    const blankLine = (): IngredientLine => ({
      productId: '',
      quantity: 1,
      unit: 'LBS',
      yieldPctOverride: null,
    });

    if (!editRecipeId) {
      setRecipeName('');
      setCategory('Salad / Panzanella');
      setDepartment('DELI_KITCHEN');
      setDepartmentTouched(false);
      setYieldPortions(10);
      setPackSize(10);
      setSplitFactor(1);
      setOutputUnit('TUB');
      setTargetRetailPrice(7.99);
      setInstructions('');
      setLaborHours(0.5);
      setLaborRate(17.6);
      setPackagingCostPerUnit(1);
      setLines([blankLine()]);
      setRecipeReady(true);
      return;
    }

    fetch('/api/recipes', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { success?: boolean; recipes?: DbRecipePayload[] }) => {
        if (cancelled) return;
        if (data.success && Array.isArray(data.recipes)) {
          const raw = data.recipes.find((recipe) => recipe.id === editRecipeId);
          if (raw) {
            const loadedCategory = raw.category ?? 'Prepared Hot Meal';
            setRecipeName(raw.name ?? '');
            setCategory(loadedCategory);
            setDepartment(
              normalizeRecipeDepartment(
                raw.outputProduct?.department ?? inferDepartmentFromRecipeCategory(loadedCategory)
              )
            );
            setDepartmentTouched(true);
            const loadedYield = raw.yieldPortions ?? 10;
            setYieldPortions(loadedYield);
            setPackSize(raw.outputProduct?.receivePackSize ?? loadedYield);
            setSplitFactor(raw.outputProduct?.splitFactor ?? 1);
            setOutputUnit(raw.outputProduct?.unitType ?? 'TUB');
            setTargetRetailPrice(raw.targetRetailPrice ?? '');
            setInstructions(raw.instructions ?? '');
            setLaborHours(raw.laborHours ?? '');
            setLaborRate(raw.laborRate ?? '');
            setPackagingCostPerUnit(raw.packagingCostPerUnit ?? '');
            const bom = raw.bomLines ?? [];
            setLines(
              bom.length > 0
                ? bom.map((line) => ({
                    productId: line.ingredientProductId,
                    quantity: line.quantityRequired,
                    unit: line.unit ?? line.ingredientProduct?.unitType ?? 'LBS',
                    yieldPctOverride: line.yieldPctOverride ?? null,
                  }))
                : [blankLine()]
            );
            setRecipeReady(true);
            return;
          }
        }
        setErrorMsg('Could not load this recipe for editing.');
        setLoadingProducts(false);
      })
      .catch(() => {
        if (cancelled) return;
        setErrorMsg('Could not load this recipe for editing.');
        setLoadingProducts(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, editRecipeId]);

  useEffect(() => {
    if (!isOpen || !recipeReady) return;
    let cancelled = false;
    const includeIds = [
      ...new Set(
        linesRef.current
          .map((line) => line.productId.trim())
          .filter((id) => id.length > 0)
      ),
    ];
    const params = new URLSearchParams({ department });
    if (includeIds.length > 0) params.set('include', includeIds.join(','));
    setLoadingProducts(true);
    setProducts([]);

    fetch(`/api/recipes/ingredient-options?${params.toString()}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = (await res.json()) as {
          success?: boolean;
          error?: string;
          options?: unknown;
        };
        if (!res.ok || !data.success) {
          throw new Error(
            typeof data.error === 'string' ? data.error : 'Could not load prep ingredients.'
          );
        }
        const options = readIngredientOptions(data.options);
        if (!options) throw new Error('Could not load prep ingredients.');
        return options;
      })
      .then((options) => {
        if (!cancelled) setProducts(options);
      })
      .catch(() => {
        if (cancelled) return;
        setProducts([]);
        setErrorMsg('Could not load ingredients at the prep location.');
      })
      .finally(() => {
        if (!cancelled) setLoadingProducts(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, recipeReady, department]);

  const optionView = useMemo(() => {
    const resolvedById = new Map(products.map((product) => [product.id, product]));
    return mergeAndPreselectBomIngredients({
      stockedOptions: products.filter((product) => product.inPrepStock),
      savedLines: lines,
      resolvedById,
    });
  }, [products, lines]);

  const handleAddLine = () => {
    setQuantityIssues([]);
    setLines((prev) => [...prev, { productId: '', quantity: 1, unit: 'LBS', yieldPctOverride: null }]);
  };

  const handleRemoveLine = (index: number) => {
    setQuantityIssues([]);
    setLines((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleLineProductChange = (index: number, productId: string) => {
    setErrorMsg(null);
    setQuantityIssues([]);
    const chosen = products.find((p) => p.id === productId);
    setLines((prev) =>
      prev.map((line, idx) =>
        idx === index
          ? {
              ...line,
              productId,
              unit: chosen?.unitType ?? line.unit,
            }
          : line
      )
    );
  };

  const handleLineQtyChange = (index: number, val: string) => {
    setQuantityIssues([]);
    const num = val === '' ? '' : parseFloat(val);
    setLines((prev) =>
      prev.map((line, idx) => (idx === index ? { ...line, quantity: num } : line))
    );
  };

  const ingredientCost = lines.reduce((acc, line) => {
    if (!line.productId || typeof line.quantity !== 'number') return acc;
    const prod = products.find((p) => p.id === line.productId);
    const unitCost = prod?.standardCost ?? 0;
    const yieldPct = resolveEffectiveYieldPct({
      catalogYieldPct: prod?.yieldPct,
      lineYieldPctOverride: line.yieldPctOverride,
    });
    return acc + apLineCostFromEpQty({ epQty: line.quantity, apUnitCost: unitCost, yieldPct });
  }, 0);

  const yieldNum = typeof yieldPortions === 'number' ? yieldPortions : 0;
  const batchEconomics = computeRecipeBatchCost({
    ingredientCost,
    laborHours: typeof laborHours === 'number' ? laborHours : 0,
    laborRatePerHour: typeof laborRate === 'number' ? laborRate : 17.6,
    packagingCostPerUnit: typeof packagingCostPerUnit === 'number' ? packagingCostPerUnit : 0,
    yieldUnits: yieldNum,
  });

  const price = typeof targetRetailPrice === 'number' ? targetRetailPrice : 0;
  const marginPct = batchEconomics.grossMarginPct(price);
  const suggestedPrices = suggestRecipeRetailPrices(batchEconomics.unitCost);
  const packNum = typeof packSize === 'number' && packSize > 0 ? packSize : yieldNum > 0 ? yieldNum : 1;
  const splitNum = typeof splitFactor === 'number' && splitFactor > 0 ? splitFactor : 1;
  const retailUnitsPerBatch = sellableUnitsPerCase(packNum, splitNum);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!recipeName.trim()) {
      setErrorMsg('Please give your recipe a name.');
      return;
    }

    if (!yieldPortions || yieldPortions <= 0) {
      setErrorMsg('Enter a valid portion yield.');
      return;
    }

    if (optionView.lines.length !== lines.length || optionView.lines.some((line) => !line.resolvable)) {
      setErrorMsg('Select an ingredient for each line before saving.');
      return;
    }

    const quantityProblems = ingredientLineQuantityIssues(lines);
    if (quantityProblems.length > 0) {
      setQuantityIssues(quantityProblems);
      setErrorMsg(quantityProblems[0]?.message ?? 'Enter a quantity greater than zero.');
      return;
    }
    setQuantityIssues([]);

    const validIngredients: {
      productId: string;
      quantity: number;
      unit: string;
      yieldPctOverride: number | null;
    }[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const selected = optionView.lines[index];
      if (!line || !selected?.resolvable || typeof line.quantity !== 'number' || line.quantity <= 0) {
        setErrorMsg('Select an ingredient for each line before saving.');
        return;
      }
      validIngredients.push({
        productId: selected.productId,
        quantity: line.quantity,
        unit: line.unit,
        yieldPctOverride: line.yieldPctOverride,
      });
    }

    const optionalNumber = (value: number | ''): number | undefined =>
      typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    const laborHoursValue = optionalNumber(laborHours);
    const laborRateValue = optionalNumber(laborRate);
    const packagingValue = optionalNumber(packagingCostPerUnit);
    const retailPriceValue = optionalNumber(targetRetailPrice);
    const packSizeValue = optionalNumber(packSize);
    const splitFactorValue = optionalNumber(splitFactor);

    setSubmitting(true);
    try {
      const payload = {
        name: recipeName.trim(),
        category,
        department: normalizeRecipeDepartment(department),
        yieldPortions,
        outputUnit,
        instructions,
        ...(packSizeValue !== undefined && packSizeValue > 0 ? { packSize: packSizeValue } : {}),
        ...(splitFactorValue !== undefined && splitFactorValue > 0
          ? { splitFactor: splitFactorValue }
          : {}),
        ...(canOverrideRecipePrice && retailPriceValue !== undefined
          ? { targetRetailPrice: retailPriceValue }
          : {}),
        ...(laborHoursValue !== undefined ? { laborHours: laborHoursValue } : {}),
        ...(laborRateValue !== undefined ? { laborRate: laborRateValue } : {}),
        ...(packagingValue !== undefined ? { packagingCostPerUnit: packagingValue } : {}),
        ingredients: validIngredients,
      };

      const res = await fetch(
        isEditMode && editRecipeId ? `/api/recipes/${editRecipeId}` : '/api/recipes',
        {
          method: isEditMode ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(
          (typeof json.error === 'string' && json.error) ||
            (typeof json.message === 'string' && json.message) ||
            'Failed to save recipe.'
        );
        return;
      }

      if (isEditMode) onRecipeUpdated?.(json.recipe);
      else onRecipeCreated?.(json.recipe);
      onClose();
    } catch {
      setErrorMsg('Network error while saving the recipe.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell open={isOpen} onClose={onClose} width="md" panelClassName="max-w-2xl border-slate-800 bg-slate-950">
        <ModalHeader className="border-slate-800/80 bg-slate-900/60 px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2 text-emerald-400">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">
                {isEditMode ? 'Edit Production Recipe (BOM)' : 'Create Production Recipe (BOM)'}
              </h2>
              <p className="text-xs text-slate-400">
                {isEditMode
                  ? 'Update yield, pricing, and ingredients — saved to the live BOM catalog.'
                  : 'Define a standard bill of materials directly from current raw inventory.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 min-w-11 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        </ModalHeader>

        <form id="manual-recipe-form" className="contents" onSubmit={handleSubmit}>
        <ModalBody className="space-y-5 p-5">
          {errorMsg ? (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-1">
              <label className="mb-1 block text-xs font-bold text-slate-300">
                Recipe Output Name *
              </label>
              <Input
                type="text"
                placeholder="e.g. Garden Herb Roasted Tomato Soup"
                value={recipeName}
                onChange={(e) => setRecipeName(e.target.value)}
                required
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">
                Catalog Department *
              </label>
              <select
                value={department}
                aria-label="Catalog Department"
                onChange={(e) => {
                  setDepartment(e.target.value);
                  setDepartmentTouched(true);
                }}
                className="min-h-11 w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:border-emerald-500/50"
              >
                {departmentOptions.map((dept) => (
                  <option key={dept.code} value={dept.code}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Category</label>
              <select
                value={category}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setCategory(nextCat);
                  if (!departmentTouched) {
                    setDepartment(inferDepartmentFromRecipeCategory(nextCat));
                  }
                }}
                className="min-h-11 w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:border-emerald-500/50"
              >
                <option value="Soup">Soup</option>
                <option value="Salad / Panzanella">Salad / Panzanella</option>
                <option value="Prepared Grab-n-Go">Prepared Grab-n-Go</option>
                <option value="Bakery">Bakery</option>
                <option value="Parfait">Parfait</option>
                <option value="Deli Main">Deli Main</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Production Number *</label>
              <Input
                type="number"
                min="1"
                step="1"
                value={yieldPortions}
                onChange={(e) => {
                  const next = e.target.value === '' ? '' : parseFloat(e.target.value);
                  setYieldPortions(next);
                  if (typeof next === 'number' && Number.isFinite(next) && next > 0) {
                    setPackSize(next);
                  }
                }}
                required
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Packaging Unit</label>
              <select
                value={outputUnit}
                onChange={(e) => setOutputUnit(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 focus:border-emerald-500/50"
              >
                <option value="TUB">Tub / Container</option>
                <option value="UNIT">Unit / Pack</option>
                <option value="LOAF">Loaf</option>
                <option value="KG">Kilogram</option>
                <option value="LITER">Liter</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Target Shelf Price ($)</label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={targetRetailPrice}
                onChange={(e) => setTargetRetailPrice(e.target.value === '' ? '' : parseFloat(e.target.value))}
                className="text-xs"
              />
              {suggestedPrices.margin35 !== null && suggestedPrices.margin40 !== null ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTargetRetailPrice(suggestedPrices.margin35 ?? '')}
                    className="min-h-11 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-bold text-emerald-300 hover:bg-slate-800"
                  >
                    35% (${suggestedPrices.margin35.toFixed(2)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetRetailPrice(suggestedPrices.margin40 ?? '')}
                    className="min-h-11 rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-2.5 text-xs font-bold text-emerald-200 hover:bg-emerald-900/50"
                  >
                    40% (${suggestedPrices.margin40.toFixed(2)})
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Pack Size</label>
              <Input
                type="number"
                min="0.01"
                step="any"
                value={packSize}
                onChange={(e) => setPackSize(e.target.value === '' ? '' : parseFloat(e.target.value))}
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Yield Divisor</label>
              <Input
                type="number"
                min="0.01"
                step="any"
                value={splitFactor}
                onChange={(e) => setSplitFactor(e.target.value === '' ? '' : parseFloat(e.target.value))}
                className="text-xs"
              />
            </div>
            <div className="flex flex-col justify-end">
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-300">
                <span className="block text-slate-400">Retail units / batch</span>
                <strong className="font-mono text-sm font-black text-emerald-300">
                  {retailUnitsPerBatch} {outputUnit}
                </strong>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Labor (hours / batch)</label>
              <Input
                type="number"
                min="0"
                step="0.25"
                value={laborHours}
                onChange={(e) =>
                  setLaborHours(e.target.value === '' ? '' : parseFloat(e.target.value))
                }
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Labor rate ($/hr)</label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={laborRate}
                onChange={(e) =>
                  setLaborRate(e.target.value === '' ? '' : parseFloat(e.target.value))
                }
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-300">Packaging ($ / unit)</label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={packagingCostPerUnit}
                onChange={(e) =>
                  setPackagingCostPerUnit(
                    e.target.value === '' ? '' : parseFloat(e.target.value)
                  )
                }
                className="text-xs"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Scale className="h-4 w-4 text-emerald-400" />
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-200">
                  Bill of Materials (Raw Ingredients from Inventory)
                </h3>
              </div>
              <button
                type="button"
                onClick={handleAddLine}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-200 hover:bg-emerald-500/20"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Ingredient
              </button>
            </div>

            {loadingProducts ? (
              <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                <span>Loading ingredients at the prep location…</span>
              </div>
            ) : (
              <div className="space-y-2">
                {lines.map((line, index) => {
                  const selection = optionView.lines[index];
                  const selectedId = selection?.resolvable ? selection.productId : '';
                  const chosen = optionView.options.find((product) => product.id === selectedId);
                  return (
                    <div
                      key={index}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 sm:grid-cols-[minmax(0,1fr)_7rem_5rem_2.75rem] sm:items-end"
                    >
                      <label className="grid gap-1 text-xs font-bold text-slate-300">
                        Ingredient
                        <select
                          value={selectedId}
                          aria-label={`Ingredient ${index + 1}`}
                          aria-invalid={!selection?.resolvable}
                          onChange={(e) => handleLineProductChange(index, e.target.value)}
                          className="min-h-11 w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 text-xs font-medium text-slate-200 focus:border-emerald-500/50"
                        >
                          <option value="">Select ingredient</option>
                          {optionView.options.map((product) => (
                            <option key={product.id} value={product.id}>
                              {formatBomIngredientOptionLabel(product)}
                            </option>
                          ))}
                        </select>
                        {!selection?.resolvable ? (
                          <span className="font-semibold text-rose-300">
                            Select an ingredient before saving.
                          </span>
                        ) : null}
                      </label>

                      <label className="grid gap-1 text-xs font-bold text-slate-300">
                        Quantity
                        <Input
                          type="number"
                          step="0.01"
                          min="0.01"
                          placeholder="Qty"
                          aria-label={`Quantity ${index + 1}`}
                          aria-invalid={quantityIssues.some((issue) => issue.index === index)}
                          value={line.quantity}
                          onChange={(e) => handleLineQtyChange(index, e.target.value)}
                          className="min-h-11 text-xs"
                        />
                        {quantityIssues
                          .filter((issue) => issue.index === index)
                          .map((issue) => (
                            <span key={issue.index} className="font-semibold text-rose-300">
                              {issue.message}
                            </span>
                          ))}
                      </label>

                      <div className="grid gap-1">
                        <span className="text-xs font-bold text-slate-300">Unit</span>
                        <p className="flex min-h-11 items-center font-mono text-xs font-bold text-slate-200">
                          {chosen?.unitType ?? line.unit}
                        </p>
                      </div>

                      <div className="sm:col-span-4 grid gap-2 rounded-lg border border-slate-800/80 bg-slate-900/40 p-2">
                        <p className="text-xs font-semibold text-slate-400">
                          Catalog yield: {normalizeYieldPct(chosen?.yieldPct)}%
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setLines((prev) =>
                                prev.map((row, idx) =>
                                  idx === index
                                    ? {
                                        ...row,
                                        yieldPctOverride:
                                          row.yieldPctOverride == null
                                            ? normalizeYieldPct(chosen?.yieldPct)
                                            : null,
                                      }
                                    : row
                                )
                              )
                            }
                            className="min-h-11 rounded-full border border-slate-700 px-3 text-xs font-bold text-slate-200"
                          >
                            {line.yieldPctOverride == null ? 'Override' : 'Clear override'}
                          </button>
                          {line.yieldPctOverride != null ? (
                            <input
                              type="number"
                              min={1}
                              max={100}
                              step={0.1}
                              value={line.yieldPctOverride}
                              aria-label={`Yield override ${index + 1}`}
                              onChange={(event) => {
                                const next = Number(event.target.value);
                                setLines((prev) =>
                                  prev.map((row, idx) =>
                                    idx === index
                                      ? {
                                          ...row,
                                          yieldPctOverride: Number.isFinite(next)
                                            ? normalizeYieldPct(next)
                                            : row.yieldPctOverride,
                                        }
                                      : row
                                  )
                                );
                              }}
                              className="min-h-11 w-24 rounded-lg border border-slate-800 bg-slate-950 px-2 font-mono text-xs tabular-nums text-slate-100"
                            />
                          ) : null}
                        </div>
                        {typeof line.quantity === 'number' && line.quantity > 0 ? (
                          <p className="font-mono text-xs tabular-nums text-slate-300">
                            Need {line.quantity} (EP) → Deducts{' '}
                            {apQtyFromEpQty(
                              line.quantity,
                              resolveEffectiveYieldPct({
                                catalogYieldPct: chosen?.yieldPct,
                                lineYieldPctOverride: line.yieldPctOverride,
                              })
                            )}{' '}
                            (AP)
                          </p>
                        ) : null}
                        <p className="font-mono text-xs tabular-nums text-emerald-300">
                          True EP Cost{' '}
                          {trueEpUnitCost(
                            chosen?.standardCost ?? 0,
                            resolveEffectiveYieldPct({
                              catalogYieldPct: chosen?.yieldPct,
                              lineYieldPctOverride: line.yieldPctOverride,
                            })
                          ).toFixed(4)}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveLine(index)}
                        disabled={lines.length <= 1}
                        aria-label={`Remove ingredient ${index + 1}`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-300 hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mt-3 grid gap-2 border-t border-slate-800/80 pt-3 text-xs sm:grid-cols-2">
              <span className="text-slate-400">
                Ingredients: <strong className="text-white">${batchEconomics.ingredientCost.toFixed(2)}</strong>
              </span>
              <span className="text-slate-400">
                Labor: <strong className="text-white">${batchEconomics.laborCost.toFixed(2)}</strong>
              </span>
              <span className="text-slate-400">
                Packaging: <strong className="text-white">${batchEconomics.packagingCost.toFixed(2)}</strong>
              </span>
              <span className="text-slate-400">
                Total batch: <strong className="text-white">${batchEconomics.totalBatchCost.toFixed(2)}</strong>
              </span>
              <span className="text-slate-400">
                Cost / unit: <strong className="text-white">${batchEconomics.unitCost.toFixed(2)}</strong>
              </span>
              <span className="text-slate-400">
                Gross margin @ shelf:{' '}
                <strong className={marginPct >= 40 ? 'text-emerald-400' : 'text-amber-400'}>
                  {marginPct}%
                </strong>
              </span>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-300">
              Production prep notes / instructions (optional)
            </label>
            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g. Rough chop roasted tomatoes and simmer with herbs for 20 minutes before blending."
              className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-emerald-500/50"
            />
          </div>

        </ModalBody>
        <ModalFooter>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
            <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={submitting || loadingProducts}
              className="w-full border-emerald-500/50 bg-emerald-500 font-bold text-slate-950 hover:bg-emerald-400 sm:w-auto"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving Recipe…
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  {isEditMode ? 'Save changes' : 'Save Production Recipe'}
                </>
              )}
            </Button>
          </div>
        </ModalFooter>
        </form>
    </ModalShell>
  );
}
