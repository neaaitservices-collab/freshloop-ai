import type { UnitDimension } from '@prisma/client';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import {
  countWeightPairAllowed,
  crossTypeSellableMultiplier,
  isCountWeightPair,
} from '@/lib/domains/inventory/countWeightConversion';
import type { UnitPickerOption } from '@/lib/domains/receiving/unitPickers';
import { validateYieldInputs } from '@/lib/domains/receiving/units';

export const PRICING_UNIT_REQUIRED = 'Choose a pack unit and a split unit from the catalog.';

/**
 * Printed and legacy codes that are not the current catalog abbreviation.
 * Looked up only after id, abbreviation, and name miss.
 */
const STORED_UNIT_ALIASES: Record<string, string> = {
  unit: 'each',
  units: 'each',
  ea: 'each',
  ct: 'each',
  count: 'each',
  pcs: 'pc',
  piece: 'pc',
  pieces: 'pc',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  ounce: 'oz',
  ounces: 'oz',
  kilogram: 'kg',
  kilograms: 'kg',
  kgs: 'kg',
  gram: 'g',
  grams: 'g',
  liter: 'l',
  litre: 'l',
  liters: 'l',
  litres: 'l',
  milliliter: 'ml',
  millilitre: 'ml',
  quart: 'l',
  quarts: 'l',
  dozen: 'dozen',
  dz: 'dozen',
  doz: 'dozen',
  cases: 'case',
  cs: 'case',
  ctn: 'case',
  bags: 'bag',
  boxes: 'box',
  bx: 'box',
  flats: 'flat',
  trays: 'tray',
  pails: 'pail',
};

export type ResolvedPricingUnit = {
  id: string;
  abbreviation: string;
  name: string;
  dimension: UnitDimension;
};

function snapshot(unit: CatalogUnitRecord): ResolvedPricingUnit {
  return {
    id: unit.id,
    abbreviation: unit.abbreviation,
    name: unit.name,
    dimension: unit.dimension,
  };
}

/**
 * Map a stored pack or split reference onto a live catalog row.
 * Accepts the catalog id, abbreviation, name, or a legacy alias.
 * Returns null when nothing in the catalog matches, so the picker can ask again.
 */
export function resolveStoredCatalogUnit(
  stored: string | null | undefined,
  units: readonly CatalogUnitRecord[]
): ResolvedPricingUnit | null {
  const raw = (stored ?? '').trim();
  if (!raw) return null;
  const active = units.filter((unit) => !unit.archived);
  if (active.length === 0) return null;
  const byId = active.find((unit) => unit.id === raw);
  if (byId) return snapshot(byId);
  const lower = raw.toLowerCase();
  const byAbbrev = active.find((unit) => unit.abbreviation.toLowerCase() === lower);
  if (byAbbrev) return snapshot(byAbbrev);
  const byName = active.find((unit) => unit.name.trim().toLowerCase() === lower);
  if (byName) return snapshot(byName);
  const alias = STORED_UNIT_ALIASES[lower];
  if (!alias) return null;
  const aliased = active.find((unit) => unit.abbreviation.toLowerCase() === alias);
  return aliased ? snapshot(aliased) : null;
}

/** A container splits into a count. It does not convert into weight or volume. */
export function pricingDimensionsCompatible(left: UnitDimension, right: UnitDimension): boolean {
  if (left === right) return true;
  if (left === 'container' && (right === 'count' || right === 'container')) return true;
  if (right === 'container' && (left === 'count' || left === 'container')) return true;
  return false;
}

export function pricingUnitPairMessage(
  packUnit: string | null | undefined,
  yieldUnit: string | null | undefined,
  catalog: readonly CatalogUnitRecord[]
): string | null {
  if (catalog.length === 0) {
    return validateYieldInputs({
      packSize: 1,
      multiplier: 1,
      splitFactor: 1,
      packUnit,
      yieldUnit,
    });
  }
  const pack = resolveStoredCatalogUnit(packUnit, catalog);
  const split = resolveStoredCatalogUnit(yieldUnit, catalog);
  if (!pack || !split) return PRICING_UNIT_REQUIRED;
  if (!pricingDimensionsCompatible(pack.dimension, split.dimension)) {
    return `Cannot convert ${pack.abbreviation} to ${split.abbreviation}. Pack size and split units must be the same measure type (weight, volume, or count).`;
  }
  return null;
}

function countWeightPromptMessage(input: {
  packUnit?: string | null;
  yieldUnit?: string | null;
  catalog: readonly CatalogUnitRecord[];
  countWeightFactor?: number | null;
  countWeightPrompt?: boolean;
}): string | null {
  if (!input.countWeightPrompt) return null;
  if (!isCountWeightPair(input.packUnit, input.yieldUnit, input.catalog)) return null;
  if (crossTypeSellableMultiplier(input.countWeightFactor) != null) return null;
  const pack =
    resolveStoredCatalogUnit(input.packUnit, input.catalog)?.abbreviation ??
    (input.packUnit ?? '').trim();
  const split =
    resolveStoredCatalogUnit(input.yieldUnit, input.catalog)?.abbreviation ??
    (input.yieldUnit ?? '').trim();
  return `Enter how many ${split} are in 1 ${pack}.`;
}

export function pricingUnitsIssue(input: {
  packSize: number;
  multiplier: number;
  splitFactor: number;
  packUnit?: string | null;
  yieldUnit?: string | null;
  catalog: readonly CatalogUnitRecord[];
  countWeightFactor?: number | null;
  countWeightPrompt?: boolean;
}): string | null {
  const factors = validateYieldInputs({
    packSize: input.packSize,
    multiplier: input.multiplier,
    splitFactor: input.splitFactor,
  });
  if (factors) return factors;
  const prompt = countWeightPromptMessage(input);
  if (prompt) return prompt;
  if (input.catalog.length === 0) {
    const legacyIssue = validateYieldInputs({
      packSize: input.packSize,
      multiplier: input.multiplier,
      splitFactor: input.splitFactor,
      packUnit: input.packUnit,
      yieldUnit: input.yieldUnit,
    });
    if (
      legacyIssue &&
      countWeightPairAllowed(input.packUnit, input.yieldUnit, input.countWeightFactor, input.catalog)
    ) {
      return null;
    }
    return legacyIssue;
  }
  const pairMessage = pricingUnitPairMessage(input.packUnit, input.yieldUnit, input.catalog);
  if (
    pairMessage &&
    countWeightPairAllowed(input.packUnit, input.yieldUnit, input.countWeightFactor, input.catalog)
  ) {
    return null;
  }
  return pairMessage;
}

/** Why Save pricing stays disabled. Null means the click can persist. */
export function pricingSaveBlockReason(input: {
  catalogReady: boolean;
  loadError: string | null;
  packSize: number;
  multiplier: number;
  splitFactor: number;
  packUnit: string;
  yieldUnit: string;
  catalog: readonly CatalogUnitRecord[];
  countWeightFactor?: number | null;
  countWeightPrompt?: boolean;
}): string | null {
  if (!input.catalogReady) return 'Loading the unit catalog…';
  if (input.loadError) return input.loadError;
  if (input.catalog.length === 0) return 'Unit catalog could not be loaded.';
  return pricingUnitsIssue(input);
}

/** Picker rows the pricing tab already loaded, shaped like catalog records. */
export function catalogRecordsFromPickerOptions(
  options: readonly UnitPickerOption[]
): CatalogUnitRecord[] {
  return options.map((option) => {
    const name = option.label.replace(/\s*\([^)]*\)\s*$/, '').trim() || option.value;
    return {
      id: option.id ?? option.value,
      name,
      abbreviation: option.value,
      dimension: option.dimension,
      factorToBase: 1,
      archived: false,
    };
  });
}
