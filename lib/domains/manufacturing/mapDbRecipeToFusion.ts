import type { RecipeFusionResult } from '@/lib/types';
import { computeRecipeBatchCost } from '@/lib/domains/manufacturing/batchCost';
import { parsePortionWeightGrams } from '@/lib/domains/labels/portionWeightGrams';
import { apLineCostFromEpQty, resolveEffectiveYieldPct } from '@/lib/domains/manufacturing/yieldMath';

export type DbRecipeForCard = {
  id: string;
  name: string;
  category?: string | null;
  targetRetailPrice?: number | null;
  yieldPortions?: number;
  portionSize?: string | null;
  laborHours?: number | null;
  laborRate?: number | null;
  packagingCostPerUnit?: number | null;
  instructions?: string | null;
  createdAt?: Date | string;
  outputProduct?: { department?: string | null } | null;
  bomLines?: Array<{
    quantityRequired: number;
    yieldPctOverride?: number | null;
    ingredientProduct?: {
      name: string;
      standardCost?: number | null;
      department?: string | null;
      yieldPct?: number | null;
    };
  }>;
};

function fusionLineCost(line: NonNullable<DbRecipeForCard['bomLines']>[number]): number {
  return apLineCostFromEpQty({
    epQty: line.quantityRequired,
    apUnitCost: Number(line.ingredientProduct?.standardCost ?? 0),
    yieldPct: resolveEffectiveYieldPct({
      catalogYieldPct: line.ingredientProduct?.yieldPct,
      lineYieldPctOverride: line.yieldPctOverride,
    }),
  });
}

const FUSION_CATEGORIES: RecipeFusionResult['category'][] = [
  'Soup',
  'Salad / Panzanella',
  'Parfait / Dessert',
  'Prepared Hot Meal',
  'Bakery / Bread',
];

function normalizeCategory(raw: string | null | undefined): RecipeFusionResult['category'] {
  if (!raw) return 'Prepared Hot Meal';
  const match = FUSION_CATEGORIES.find((c) => c.toLowerCase() === raw.toLowerCase());
  if (match) return match;
  if (raw.toLowerCase().includes('panzanella')) return 'Salad / Panzanella';
  if (raw.toLowerCase().includes('parfait')) return 'Parfait / Dessert';
  if (raw.toLowerCase().includes('bakery') || raw.toLowerCase().includes('bread')) {
    return 'Bakery / Bread';
  }
  if (raw.toLowerCase().includes('soup')) return 'Soup';
  return 'Prepared Hot Meal';
}

export function recipeHasMarginInputs(r: DbRecipeForCard): boolean {
  const retail = r.targetRetailPrice;
  if (retail == null || !(Number(retail) > 0)) return false;
  for (const line of r.bomLines ?? []) {
    const cost = line.ingredientProduct?.standardCost;
    if (cost == null || !(Number(cost) > 0)) return false;
  }
  return true;
}

export function mapDbRecipeToFusionResult(r: DbRecipeForCard): RecipeFusionResult {
  const marginInputs = recipeHasMarginInputs(r);
  const ingredientCost = marginInputs
    ? (r.bomLines ?? []).reduce(
        (sum, line) => sum + fusionLineCost(line),
        0
      )
    : 0;
  const yieldPortions = Math.max(0, r.yieldPortions ?? 0);
  const portionSize = r.portionSize?.trim() || null;
  const portionWeightGrams = parsePortionWeightGrams(portionSize);
  const retail = marginInputs ? Number(r.targetRetailPrice) : 0;
  const batch = computeRecipeBatchCost({
    ingredientCost,
    laborHours: Number(r.laborHours ?? 0),
    laborRatePerHour: Number(r.laborRate ?? 17.6),
    packagingCostPerUnit: Number(r.packagingCostPerUnit ?? 0),
    yieldUnits: yieldPortions || 1,
    ingredients: marginInputs
      ? (r.bomLines ?? []).map((line) => ({
          name: line.ingredientProduct?.name ?? 'Ingredient',
          movingAverageCost: null,
          standardCost: line.ingredientProduct?.standardCost ?? null,
        }))
      : undefined,
  });

  return {
    id: r.id,
    recipeName: r.name,
    category: normalizeCategory(r.category),
    outputDepartment: r.outputProduct?.department ?? undefined,
    ingredientsUsed: (r.bomLines ?? []).map((line) => ({
      name: line.ingredientProduct?.name ?? 'Ingredient',
      quantity: String(line.quantityRequired),
      department: (line.ingredientProduct?.department as RecipeFusionResult['ingredientsUsed'][number]['department']) ?? 'PANTRY',
      estimatedCost: fusionLineCost(line),
    })),
    portionSize,
    portionWeightGrams,
    estimatedYield: yieldPortions ? `${yieldPortions} portions` : '—',
    estimatedCost: batch.totalBatchCost,
    targetRetailPrice: retail,
    grossMarginPct: marginInputs ? batch.grossMarginPct(retail) : Number.NaN,
    instructions: r.instructions
      ? r.instructions.split(/\n+/).filter((s) => s.trim().length > 0)
      : [],
    prepTimeMinutes: 0,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
  };
}
