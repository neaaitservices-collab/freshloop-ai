import { roundCad, formatCad } from '@/lib/utils/money';
import {
  assertUnitPickersAligned,
  invoiceLineUnitPickerOptions,
  pricingYieldUnitPickerOptions,
  receiveScreenUnitPickerOptions,
  type UnitPickerOption,
} from '@/lib/domains/receiving/unitPickers';

export type { UnitPickerOption };
export {
  assertUnitPickersAligned,
  invoiceLineUnitPickerOptions,
  pricingYieldUnitPickerOptions,
  receiveScreenUnitPickerOptions,
};

/** Yield and pack pickers share catalog abbreviations. */
export type RetailUnit = string;

/** Catalog units for pack size and split-into. `each` and `units` are the same count. */
export const YIELD_MEASURE_UNITS = [
  'g',
  'kg',
  'lb',
  'oz',
  'ml',
  'L',
  'quart',
  'pint',
  'each',
  'units',
  'dozen',
  'bunch',
  'case',
] as const;

export type YieldMeasureUnit = (typeof YIELD_MEASURE_UNITS)[number];

export type MeasureKind = 'weight' | 'volume' | 'count';

/** International pound. 1 lb = 0.45359237 kg. */
export const KG_PER_LB = 0.45359237;

const ML_PER_QUART = 946.352946;
const ML_PER_PINT = 473.176473;

type UnitSpec = {
  kind: MeasureKind;
  label: string;
  /** Grams, milliliters, or eaches. NaN means same kind but no standard conversion. */
  toBase: number;
};

const UNIT_SPEC: Record<YieldMeasureUnit, UnitSpec> = {
  g: { kind: 'weight', label: 'g', toBase: 1 },
  kg: { kind: 'weight', label: 'kg', toBase: 1000 },
  lb: { kind: 'weight', label: 'lb', toBase: KG_PER_LB * 1000 },
  oz: { kind: 'weight', label: 'oz', toBase: (KG_PER_LB * 1000) / 16 },
  ml: { kind: 'volume', label: 'ml', toBase: 1 },
  L: { kind: 'volume', label: 'L', toBase: 1000 },
  quart: { kind: 'volume', label: 'quart', toBase: ML_PER_QUART },
  pint: { kind: 'volume', label: 'pint', toBase: ML_PER_PINT },
  each: { kind: 'count', label: 'each', toBase: 1 },
  units: { kind: 'count', label: 'units', toBase: 1 },
  dozen: { kind: 'count', label: 'dozen', toBase: 12 },
  bunch: { kind: 'count', label: 'bunch', toBase: Number.NaN },
  case: { kind: 'count', label: 'case', toBase: Number.NaN },
};

export const YIELD_UNIT_GROUPS: ReadonlyArray<{
  label: string;
  options: ReadonlyArray<{ value: YieldMeasureUnit; label: string }>;
}> = [
  {
    label: 'Weight',
    options: ['g', 'kg', 'lb', 'oz'].map((value) => ({
      value: value as YieldMeasureUnit,
      label: UNIT_SPEC[value as YieldMeasureUnit].label,
    })),
  },
  {
    label: 'Volume',
    options: ['ml', 'L', 'quart', 'pint'].map((value) => ({
      value: value as YieldMeasureUnit,
      label: UNIT_SPEC[value as YieldMeasureUnit].label,
    })),
  },
  {
    label: 'Count',
    options: ['each', 'units', 'dozen', 'bunch', 'case'].map((value) => ({
      value: value as YieldMeasureUnit,
      label: UNIT_SPEC[value as YieldMeasureUnit].label,
    })),
  },
];

export function isYieldMeasureUnit(value: string | null | undefined): value is YieldMeasureUnit {
  return YIELD_MEASURE_UNITS.some((unit) => unit === value);
}

export function measureKindOf(unit: string | null | undefined): MeasureKind | null {
  if (!isYieldMeasureUnit(unit)) return null;
  return UNIT_SPEC[unit].kind;
}

/**
 * Factor to multiply a quantity in `from` to express it in `to`.
 * Null when the units are different measure types, or the same type with no standard factor (bunch, case).
 */
export function conversionFactor(from: string, to: string): number | null {
  if (!isYieldMeasureUnit(from) || !isYieldMeasureUnit(to)) return null;
  const left = UNIT_SPEC[from];
  const right = UNIT_SPEC[to];
  if (left.kind !== right.kind) return null;
  if (!Number.isFinite(left.toBase) || !Number.isFinite(right.toBase) || right.toBase === 0) return null;
  return left.toBase / right.toBase;
}

export function crossTypeConversionMessage(packUnit: string, yieldUnit: string): string | null {
  const packKind = measureKindOf(packUnit);
  const yieldKind = measureKindOf(yieldUnit);
  if (!packKind || !yieldKind) {
    return 'Choose a pack unit and a split unit from the catalog.';
  }
  if (packKind === yieldKind) return null;
  return `Cannot convert ${packUnit} to ${yieldUnit}. Pack size and split units must be the same measure type (weight, volume, or count).`;
}

export function yieldFactorMessage(label: string, value: number): string | null {
  if (!Number.isFinite(value) || !(value > 0)) {
    return `${label} must be a finite number greater than 0.`;
  }
  if (value > 1_000_000) {
    return `${label} must be at most 1,000,000.`;
  }
  return null;
}

export function validateYieldInputs(input: {
  packSize: number;
  multiplier: number;
  splitFactor: number;
  packUnit?: string | null;
  yieldUnit?: string | null;
}): string | null {
  const packError = yieldFactorMessage('Pack size', input.packSize);
  if (packError) return packError;
  const multiplierError = yieldFactorMessage('Multiplier', input.multiplier);
  if (multiplierError) return multiplierError;
  const splitError = yieldFactorMessage('Split factor', input.splitFactor);
  if (splitError) return splitError;
  if (input.packUnit && input.yieldUnit) {
    return crossTypeConversionMessage(input.packUnit, input.yieldUnit);
  }
  return null;
}

/** Sellable units = pack size × multiplier ÷ split factor. */
export function sellableUnitCount(packSize: number, multiplier: number, splitFactor: number): number {
  if (!Number.isFinite(packSize) || !Number.isFinite(multiplier) || !Number.isFinite(splitFactor)) return 0;
  if (!(packSize > 0) || !(multiplier > 0) || !(splitFactor > 0)) return 0;
  return (packSize * multiplier) / splitFactor;
}

/** Short label for the per-measure stat and the floor-price unit. */
export function sellableMeasureLabel(unit: string): string {
  if (unit === 'lbs' || unit === 'lb') return 'lb';
  if (unit === 'quarts' || unit === 'quart') return 'quart';
  if (unit === 'units' || unit === 'each') return 'unit';
  if (unit.trim().toLowerCase() === 'pc') return 'piece';
  return unit;
}

/**
 * Dollars per piece.
 * Sellable pieces = pack size / yield divisor (× multiplier when the pack is counted more than once).
 * Unit cost = case cost / sellable pieces.
 */
export function perPieceUnitCost(
  caseCost: number,
  packSize: number,
  yieldDivisor: number,
  multiplier = 1
): number | null {
  if (!Number.isFinite(caseCost) || caseCost < 0) return null;
  const pieces = sellableUnitCount(packSize, multiplier, yieldDivisor);
  if (!(pieces > 0)) return null;
  return caseCost / pieces;
}

function isPieceAbbrev(unit: string): boolean {
  return unit.trim().toLowerCase() === 'pc';
}

/** 35% floor is unit cost / 0.65. 40% floor is unit cost / 0.60. */
export function floorPriceAtMargin(unitCost: number, margin: '35' | '40'): number | null {
  if (!Number.isFinite(unitCost) || unitCost < 0) return null;
  const room = margin === '35' ? 0.65 : 0.60;
  return roundCad(unitCost / room);
}

export type MeasurePrices = {
  unitCost: number;
  floor35: number | null;
  floor40: number | null;
};

export type PricePerMeasure = {
  sellableUnits: number;
  perSellable: MeasurePrices;
  perKg: MeasurePrices | null;
  perLb: MeasurePrices | null;
};

function measurePrices(unitCost: number): MeasurePrices {
  return {
    unitCost,
    floor35: floorPriceAtMargin(unitCost, '35'),
    floor40: floorPriceAtMargin(unitCost, '40'),
  };
}

function quantityInKg(quantity: number, unit: YieldMeasureUnit): number | null {
  if (UNIT_SPEC[unit].kind !== 'weight' || !Number.isFinite(UNIT_SPEC[unit].toBase)) return null;
  return (quantity * UNIT_SPEC[unit].toBase) / 1000;
}

/**
 * Unit cost per sellable unit, plus per-kg and per-lb references when the pack is a weight.
 * Physical weight uses the pack size and pack unit. The multiplier only changes how that pack is counted for sale.
 */
export function pricePerMeasure(input: {
  caseCost: number;
  packSize: number;
  multiplier: number;
  splitFactor: number;
  packUnit: string;
  yieldUnit: string;
}): PricePerMeasure | null {
  if (!Number.isFinite(input.caseCost) || input.caseCost < 0) return null;
  // `pc` is a catalog piece and is not in the legacy yield table, so the
  // cross-type check rejects it and the pricing card renders no stat.
  if (isPieceAbbrev(input.yieldUnit)) {
    const factorError = validateYieldInputs({
      packSize: input.packSize,
      multiplier: input.multiplier,
      splitFactor: input.splitFactor,
    });
    if (factorError) return null;
    const packKind = measureKindOf(input.packUnit);
    if (packKind && packKind !== 'count') return null;
    const unitCost = perPieceUnitCost(
      input.caseCost,
      input.packSize,
      input.splitFactor,
      input.multiplier
    );
    if (unitCost == null) return null;
    const sellableUnits = sellableUnitCount(input.packSize, input.multiplier, input.splitFactor);
    return {
      sellableUnits,
      perSellable: measurePrices(unitCost),
      perKg: null,
      perLb: null,
    };
  }
  if (validateYieldInputs(input)) return null;
  const sellableUnits = sellableUnitCount(input.packSize, input.multiplier, input.splitFactor);
  if (!(sellableUnits > 0)) return null;
  const perSellable = measurePrices(input.caseCost / sellableUnits);
  if (!isYieldMeasureUnit(input.packUnit)) {
    return { sellableUnits, perSellable, perKg: null, perLb: null };
  }
  const kg = quantityInKg(input.packSize, input.packUnit);
  if (kg == null || !(kg > 0)) {
    return { sellableUnits, perSellable, perKg: null, perLb: null };
  }
  const lb = kg / KG_PER_LB;
  return {
    sellableUnits,
    perSellable,
    perKg: measurePrices(input.caseCost / kg),
    perLb: measurePrices(input.caseCost / lb),
  };
}

/** Non-blocking warning when the new unit cost moves more than 50% from the saved unit cost. */
export function unitCostChangeWarning(currentUnitCost: number, nextUnitCost: number): string | null {
  if (!(currentUnitCost > 0) || !Number.isFinite(nextUnitCost) || nextUnitCost < 0) return null;
  const change = Math.abs(nextUnitCost - currentUnitCost) / currentUnitCost;
  if (change > 0.5) {
    return `Unit cost changes by more than 50% (${formatCad(currentUnitCost)} to ${formatCad(nextUnitCost)}). Confirm to save this price.`;
  }
  return null;
}

export class YieldPricingError extends Error {
  readonly statusCode: number;
  readonly confirmRequired: boolean;

  constructor(message: string, confirmRequired = false) {
    super(message);
    this.name = 'YieldPricingError';
    this.statusCode = confirmRequired ? 409 : 400;
    this.confirmRequired = confirmRequired;
  }
}

/** Map a stored catalog unitType (and legacy retail labels) onto the yield catalog. */
export function catalogUnitFromLegacy(unitType: string, retailUnit?: string | null): YieldMeasureUnit {
  if (isYieldMeasureUnit(retailUnit)) return retailUnit;
  if (retailUnit === 'lbs') return 'lb';
  if (retailUnit === 'quarts') return 'quart';
  switch (unitType) {
    case 'KG':
      return 'kg';
    case 'LBS':
      return 'lb';
    case 'LITER':
      return 'L';
    case 'ML':
      return 'ml';
    case 'BUNCH':
      return 'bunch';
    case 'CASE':
      return 'case';
    default:
      return 'units';
  }
}

/** Coarse catalog `UnitType` stored beside the finer measure strings. */
export function unitTypeForMeasure(unit: string): 'KG' | 'LBS' | 'LITER' | 'ML' | 'UNIT' | 'BUNCH' | 'CASE' {
  switch (unit) {
    case 'kg':
    case 'g':
      return 'KG';
    case 'lb':
    case 'lbs':
    case 'oz':
      return 'LBS';
    case 'L':
    case 'quart':
    case 'quarts':
    case 'pint':
      return 'LITER';
    case 'ml':
      return 'ML';
    case 'bunch':
      return 'BUNCH';
    case 'case':
      return 'CASE';
    default:
      return 'UNIT';
  }
}

/** Match `yield_multiplier` Decimal(14, 6). */
export function roundYieldMultiplier(value: number): number {
  if (!Number.isFinite(value)) return value;
  return Number(value.toFixed(6));
}

export function formatConversionFactor(factor: number): string {
  if (!Number.isFinite(factor) || !(factor > 0)) return '1';
  if (Number.isInteger(factor)) return String(factor);
  return factor.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
}

const LEGACY_RETAIL_ALIASES: Record<string, string> = {
  units: 'each',
  unit: 'each',
  lbs: 'lb',
  lb: 'lb',
  quarts: 'L',
  quart: 'L',
  ct: 'each',
  count: 'each',
};

type CatalogAbbrev = { abbreviation: string };

export function normalizeRetailUnitAbbrev(
  value: string | undefined | null,
  units: readonly CatalogAbbrev[]
): string {
  const allowed = new Set(units.map((row) => row.abbreviation.toLowerCase()));
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) return 'each';
  if (allowed.has(raw)) return raw;
  const legacy = LEGACY_RETAIL_ALIASES[raw];
  if (legacy && allowed.has(legacy)) return legacy;
  return 'each';
}

export function sellableUnitShortLabelFromCatalog(
  abbrev: string,
  units: readonly CatalogAbbrev[]
): string {
  const row = units.find((unit) => unit.abbreviation.toLowerCase() === abbrev.toLowerCase());
  return row?.abbreviation ?? abbrev;
}

export function retailUnitForUnitType(
  unitType: string,
  units: readonly CatalogAbbrev[]
): RetailUnit {
  if (unitType === 'LBS' || unitType === 'KG') return normalizeRetailUnitAbbrev('lb', units);
  if (unitType === 'LITER' || unitType === 'ML') return normalizeRetailUnitAbbrev('L', units);
  return normalizeRetailUnitAbbrev('each', units);
}
