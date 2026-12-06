import {
  CATALOG_DEPARTMENTS,
  canonicalDepartmentCode,
} from '@/lib/domains/inventory/inventoryCatalog';
import { computeRecipeBatchCost } from '@/lib/domains/manufacturing/batchCost';
import { sellableUnitsPerCase } from '@/lib/domains/receiving/yieldPricing';
import type { DepartmentType } from '@/lib/types';

const VALID_DEPARTMENTS = new Set<string>(CATALOG_DEPARTMENTS);

const DEPARTMENT_ALIASES: Record<string, DepartmentType> = {
  DELI: 'DELI_KITCHEN',
  DELI_KITCHEN: 'DELI_KITCHEN',
  DELI_PRODUCTION: 'DELI_KITCHEN',
  PRODUCTION: 'DELI_KITCHEN',
  PREPARED: 'DELI_KITCHEN',
  PREPARED_FOODS: 'DELI_KITCHEN',
  PREPARED_GRAB_N_GO: 'DELI_KITCHEN',
  PRODUCE: 'PRODUCE',
  DAIRY: 'DAIRY',
  BAKERY: 'BAKERY',
  PANTRY: 'PANTRY',
  GROCERY: 'GROCERY',
  BEER_ALCOHOL: 'BEER_ALCOHOL',
  BEER_AND_ALCOHOL: 'BEER_ALCOHOL',
  ALCOHOL: 'BEER_ALCOHOL',
};

export class RecipeDepartmentError extends Error {
  readonly code = 'INVALID_RECIPE_DEPARTMENT';
  readonly statusCode = 400;

  constructor(raw: string) {
    super(`Unknown catalog department "${raw}". Choose a valid store department.`);
    this.name = 'RecipeDepartmentError';
  }
}

function tryNormalizeDepartment(raw: string): DepartmentType | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const canonical = canonicalDepartmentCode(trimmed);
  if (VALID_DEPARTMENTS.has(canonical)) return canonical as DepartmentType;
  const aliased = DEPARTMENT_ALIASES[canonical];
  if (aliased) return aliased;
  const underscored = trimmed
    .toUpperCase()
    .replace(/&/g, 'AND')
    .replace(/\s*\/\s*/g, '_')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_');
  if (VALID_DEPARTMENTS.has(underscored)) return underscored as DepartmentType;
  return DEPARTMENT_ALIASES[underscored] ?? null;
}

/** Infer a sensible catalog department from a recipe category when department is omitted. */
export function inferDepartmentFromRecipeCategory(category?: string | null): DepartmentType {
  const lower = (category ?? '').trim().toLowerCase();
  if (!lower) return 'DELI_KITCHEN';
  if (lower.includes('bakery') || lower.includes('bread') || lower.includes('pastry')) {
    return 'BAKERY';
  }
  if (lower.includes('salad') || lower.includes('produce') || lower.includes('fruit') || lower.includes('veg')) {
    return 'PRODUCE';
  }
  if (lower.includes('dairy') || lower.includes('parfait') || lower.includes('yogurt') || lower.includes('cheese')) {
    return 'DAIRY';
  }
  if (lower.includes('pantry') || lower.includes('sauce') || lower.includes('preserve') || lower.includes('jam')) {
    return 'PANTRY';
  }
  if (lower.includes('grocery')) {
    return 'GROCERY';
  }
  if (lower.includes('beer') || lower.includes('alcohol') || lower.includes('wine')) {
    return 'BEER_ALCOHOL';
  }
  return 'DELI_KITCHEN';
}

/**
 * Resolve the canonical `DepartmentType` for a recipe's finished catalog SKU.
 * Throws `RecipeDepartmentError` when an explicit `department` string is invalid.
 */
export function normalizeRecipeDepartment(
  explicitDepartment?: string | null,
  category?: string | null
): DepartmentType {
  if (explicitDepartment !== undefined && explicitDepartment !== null && explicitDepartment.trim() !== '') {
    const resolved = tryNormalizeDepartment(explicitDepartment);
    if (!resolved) {
      throw new RecipeDepartmentError(explicitDepartment.trim());
    }
    return resolved;
  }
  return inferDepartmentFromRecipeCategory(category);
}

/** Standard FreshLoop margin presets: 35% (`Unit Cost / 0.65`) and 40% (`Unit Cost / 0.60`). */
export function suggestRecipeRetailPrices(unitCost: number): {
  margin35: number | null;
  margin40: number | null;
} {
  if (!Number.isFinite(unitCost) || unitCost <= 0) {
    return { margin35: null, margin40: null };
  }
  return {
    margin35: Number((unitCost / 0.65).toFixed(2)),
    margin40: Number((unitCost / 0.6).toFixed(2)),
  };
}

export interface RecipeCatalogPricingInput {
  yieldPortions: number;
  packSize?: number | null;
  splitFactor?: number | null;
  ingredientCost: number;
  laborHours: number;
  laborRatePerHour: number;
  packagingCostPerUnit: number;
  targetRetailPrice?: number | null;
  targetMarginPct?: number | null;
  fallbackRetailPrice?: number;
}

export interface RecipeCatalogPricingResult {
  receivePackSize: number;
  splitFactor: number;
  casePackSize: number;
  totalBatchCost: number;
  unitCost: number;
  suggestedPrice35: number | null;
  suggestedPrice40: number | null;
  retailPrice: number;
  targetMargin: number;
}

/**
 * Computes pack/yield divisor math (`Pack Size / Yield Divisor`), unit cost, and
 * target retail price (using `Unit Cost / 0.65` for 35% margin or `Unit Cost / 0.60` for 40% margin).
 */
export function computeRecipeCatalogFields(
  input: RecipeCatalogPricingInput
): RecipeCatalogPricingResult {
  const safeYield = Number.isFinite(input.yieldPortions) && input.yieldPortions > 0
    ? Number(input.yieldPortions.toFixed(4))
    : 1;
  const receivePackSize =
    input.packSize != null && Number.isFinite(input.packSize) && input.packSize > 0
      ? Number(input.packSize.toFixed(4))
      : safeYield;
  const splitFactor =
    input.splitFactor != null && Number.isFinite(input.splitFactor) && input.splitFactor > 0
      ? Number(input.splitFactor.toFixed(4))
      : 1;
  const casePackSize = sellableUnitsPerCase(receivePackSize, splitFactor);

  const batch = computeRecipeBatchCost({
    ingredientCost: input.ingredientCost,
    laborHours: input.laborHours,
    laborRatePerHour: input.laborRatePerHour,
    packagingCostPerUnit: input.packagingCostPerUnit,
    yieldUnits: safeYield,
  });

  const unitCost = batch.unitCost;
  const presets = suggestRecipeRetailPrices(unitCost);
  const requestedMarginRatio =
    input.targetMarginPct != null &&
    Number.isFinite(input.targetMarginPct) &&
    input.targetMarginPct > 0 &&
    input.targetMarginPct < 100
      ? Number((input.targetMarginPct / 100).toFixed(4))
      : 0.4;

  let retailPrice: number;
  if (
    input.targetRetailPrice != null &&
    Number.isFinite(input.targetRetailPrice) &&
    input.targetRetailPrice > 0
  ) {
    retailPrice = Number(input.targetRetailPrice.toFixed(2));
  } else if (unitCost > 0) {
    retailPrice = Number((unitCost / (1 - requestedMarginRatio)).toFixed(2));
  } else {
    retailPrice = Number((input.fallbackRetailPrice ?? 6.99).toFixed(2));
  }

  const effectiveMargin =
    retailPrice > 0 && unitCost > 0
      ? Number(Math.max(0.05, Math.min(0.95, (retailPrice - unitCost) / retailPrice)).toFixed(4))
      : requestedMarginRatio;

  return {
    receivePackSize,
    splitFactor,
    casePackSize,
    totalBatchCost: batch.totalBatchCost,
    unitCost,
    suggestedPrice35: presets.margin35,
    suggestedPrice40: presets.margin40,
    retailPrice,
    targetMargin: effectiveMargin,
  };
}
