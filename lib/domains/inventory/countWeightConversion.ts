import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import {
  conversionFactor,
  floorPriceAtMargin,
  measureKindOf,
  sellableUnitCount,
} from '@/lib/domains/receiving/units';

export type MeasureFamily = 'weight' | 'count' | 'volume';

export type ParsedNameWeight = {
  amount: number;
  unit: 'lb' | 'kg';
};

const COUNT_WEIGHT_FACTOR_MAX = 1_000_000;

const LEGACY_ALIASES: Record<string, string> = {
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

const LEGACY_CONTAINER_OR_COUNT = new Set([
  'each',
  'pc',
  'dozen',
  'bunch',
  'case',
  'bag',
  'box',
  'flat',
  'tray',
  'pail',
]);

function normalizeUnitToken(unit: string | null | undefined): string {
  return (unit ?? '').trim();
}

function familyFromCatalogDimension(
  dimension: CatalogUnitRecord['dimension']
): MeasureFamily | null {
  if (dimension === 'weight') return 'weight';
  if (dimension === 'volume') return 'volume';
  if (dimension === 'count' || dimension === 'container') return 'count';
  return null;
}

function resolveCatalogUnit(
  stored: string,
  catalog: readonly CatalogUnitRecord[]
): CatalogUnitRecord | null {
  const active = catalog.filter((unit) => !unit.archived);
  if (active.length === 0) return null;
  const byId = active.find((unit) => unit.id === stored);
  if (byId) return byId;
  const lower = stored.toLowerCase();
  const byAbbrev = active.find((unit) => unit.abbreviation.toLowerCase() === lower);
  if (byAbbrev) return byAbbrev;
  const byName = active.find((unit) => unit.name.trim().toLowerCase() === lower);
  if (byName) return byName;
  const alias = LEGACY_ALIASES[lower];
  if (!alias) return null;
  return active.find((unit) => unit.abbreviation.toLowerCase() === alias) ?? null;
}

function familyFromLegacy(unit: string): MeasureFamily | null {
  const lower = unit.toLowerCase();
  const aliased = LEGACY_ALIASES[lower] ?? lower;
  if (aliased === 'pc') return 'count';
  if (LEGACY_CONTAINER_OR_COUNT.has(aliased)) return 'count';
  const kind = measureKindOf(unit) ?? measureKindOf(aliased === 'l' ? 'L' : aliased);
  if (kind === 'weight' || kind === 'volume' || kind === 'count') return kind;
  return null;
}

/** Catalog dimension when the unit resolves; otherwise the legacy units table. Containers count as count. */
export function measureFamilyOf(
  unit: string | null | undefined,
  catalog?: readonly CatalogUnitRecord[]
): MeasureFamily | null {
  const raw = normalizeUnitToken(unit);
  if (!raw) return null;
  if (catalog && catalog.length > 0) {
    const resolved = resolveCatalogUnit(raw, catalog);
    if (resolved) return familyFromCatalogDimension(resolved.dimension);
  }
  return familyFromLegacy(raw);
}

/** True only for weight ↔ count/container. Volume pairs stay false. */
export function isCountWeightPair(
  packUnit: string | null | undefined,
  splitUnit: string | null | undefined,
  catalog?: readonly CatalogUnitRecord[]
): boolean {
  const pack = measureFamilyOf(packUnit, catalog);
  const split = measureFamilyOf(splitUnit, catalog);
  if (!pack || !split) return false;
  return (pack === 'weight' && split === 'count') || (pack === 'count' && split === 'weight');
}

/** Valid split-units-per-pack-unit factor, or null. */
export function crossTypeSellableMultiplier(factor: number | null | undefined): number | null {
  if (factor == null) return null;
  if (!Number.isFinite(factor) || !(factor > 0) || factor > COUNT_WEIGHT_FACTOR_MAX) return null;
  return factor;
}

export function countWeightPairAllowed(
  packUnit: string | null | undefined,
  splitUnit: string | null | undefined,
  factor: number | null | undefined,
  catalog?: readonly CatalogUnitRecord[]
): boolean {
  return isCountWeightPair(packUnit, splitUnit, catalog) && crossTypeSellableMultiplier(factor) != null;
}

export function inverseFactor(factor: number): number | null {
  const valid = crossTypeSellableMultiplier(factor);
  if (valid == null) return null;
  return 1 / valid;
}

/**
 * Pull a printed case weight out of an item name.
 * "25LB", "25 LB", "25LBS", "10 lb.", "5KG", "5 kg" → { amount, unit }.
 */
export function parseWeightFromItemName(name: string | null | undefined): ParsedNameWeight | null {
  const raw = (name ?? '').trim();
  if (!raw) return null;
  const matches = [...raw.matchAll(/(\d+(?:\.\d+)?)\s*(kgs?|lbs?)\b\.?/gi)];
  const last = matches.at(-1);
  if (!last) return null;
  const amount = Number(last[1]);
  if (!Number.isFinite(amount) || !(amount > 0)) return null;
  const token = last[2].toLowerCase();
  const unit = token.startsWith('kg') ? 'kg' : 'lb';
  return { amount, unit };
}

function catalogAbbreviation(
  unit: string,
  catalog?: readonly CatalogUnitRecord[]
): string {
  if (catalog && catalog.length > 0) {
    const resolved = resolveCatalogUnit(unit, catalog);
    if (resolved) return resolved.abbreviation;
  }
  const lower = unit.trim().toLowerCase();
  const aliased = LEGACY_ALIASES[lower] ?? lower;
  if (aliased === 'l') return 'L';
  return aliased;
}

function nameWeightInUnit(
  parsed: ParsedNameWeight,
  targetUnit: string,
  catalog?: readonly CatalogUnitRecord[]
): number | null {
  const target = catalogAbbreviation(targetUnit, catalog);
  const factor = conversionFactor(parsed.unit, target);
  if (factor == null) return null;
  const converted = parsed.amount * factor;
  return Number.isFinite(converted) && converted > 0 ? converted : null;
}

/**
 * Suggested split units per pack unit from a printed name weight.
 * Suggestion only — callers must not persist it automatically.
 */
export function suggestedFactorFromName(
  name: string | null | undefined,
  packSize: number,
  packUnit: string | null | undefined,
  splitUnit: string | null | undefined,
  catalog?: readonly CatalogUnitRecord[]
): number | null {
  if (!(packSize > 0) || !Number.isFinite(packSize)) return null;
  if (!isCountWeightPair(packUnit, splitUnit, catalog)) return null;
  const parsed = parseWeightFromItemName(name);
  if (!parsed) return null;
  const packFamily = measureFamilyOf(packUnit, catalog);
  const splitFamily = measureFamilyOf(splitUnit, catalog);
  if (packFamily === 'count' && splitFamily === 'weight' && splitUnit) {
    const weight = nameWeightInUnit(parsed, splitUnit, catalog);
    if (weight == null) return null;
    return crossTypeSellableMultiplier(weight / packSize);
  }
  if (packFamily === 'weight' && splitFamily === 'count' && packUnit) {
    if (packSize !== 1) return null;
    const weight = nameWeightInUnit(parsed, packUnit, catalog);
    if (weight == null || !(weight > 0)) return null;
    return crossTypeSellableMultiplier(1 / weight);
  }
  return null;
}

export type CountWeightPriceStats = {
  sellableUnits: number;
  perSellable: {
    unitCost: number;
    floor35: number | null;
    floor40: number | null;
  };
};

/** Sellable count and per-split-unit cost using the count/weight factor as the yield multiplier. */
export function countWeightPriceStats(input: {
  caseCost: number;
  packSize: number;
  splitFactor: number;
  factor: number;
}): CountWeightPriceStats | null {
  const factor = crossTypeSellableMultiplier(input.factor);
  if (factor == null) return null;
  if (!Number.isFinite(input.caseCost) || input.caseCost < 0) return null;
  const sellableUnits = sellableUnitCount(input.packSize, factor, input.splitFactor);
  if (!(sellableUnits > 0)) return null;
  const unitCost = input.caseCost / sellableUnits;
  return {
    sellableUnits,
    perSellable: {
      unitCost,
      floor35: floorPriceAtMargin(unitCost, '35'),
      floor40: floorPriceAtMargin(unitCost, '40'),
    },
  };
}
