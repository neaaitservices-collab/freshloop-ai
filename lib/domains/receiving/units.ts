import { roundCad, formatCad } from '@/lib/utils/money';
import { CONTAINER_UNITS, quantityKindForInvoiceUnit, type ContainerUnit } from '@/lib/domains/receiving/invoiceUnitKind';

export type UnitDimension = 'weight' | 'volume' | 'count' | 'container';

/** One catalog row. A later store can replace `unitCatalog` without changing the pickers. */
export type UnitDefinition = {
  code: string;
  label: string;
  abbreviation: string;
  dimension: UnitDimension;
  /** Multiply a quantity in this unit to reach the dimension base (g, ml, or each). NaN means no standard factor. */
  factorToBase: number;
};

export type MeasureKind = 'weight' | 'volume' | 'count';

/** International pound. 1 lb = 0.45359237 kg. */
export const KG_PER_LB = 0.45359237;

const ML_PER_QUART = 946.352946;
const ML_PER_PINT = 473.176473;

function defineUnit<C extends string>(
  code: C,
  dimension: UnitDimension,
  factorToBase: number,
  label = code,
  abbreviation = code
): UnitDefinition & { code: C } {
  return { code, label, abbreviation, dimension, factorToBase };
}

/** Pricing tab units. Case stays a count here; the receive picker adds it again with the containers. */
const PRICING_UNIT_CATALOG = [
  defineUnit('g', 'weight', 1),
  defineUnit('kg', 'weight', 1000),
  defineUnit('lb', 'weight', KG_PER_LB * 1000),
  defineUnit('oz', 'weight', (KG_PER_LB * 1000) / 16),
  defineUnit('ml', 'volume', 1),
  defineUnit('L', 'volume', 1000),
  defineUnit('quart', 'volume', ML_PER_QUART),
  defineUnit('pint', 'volume', ML_PER_PINT),
  defineUnit('each', 'count', 1),
  defineUnit('units', 'count', 1),
  defineUnit('dozen', 'count', 12),
  defineUnit('bunch', 'count', Number.NaN),
  defineUnit('case', 'count', Number.NaN),
] as const;

type PricingCode = (typeof PRICING_UNIT_CATALOG)[number]['code'];

/** Catalog units for pack size and split-into. `each` and `units` are the same count. */
export const YIELD_MEASURE_UNITS = PRICING_UNIT_CATALOG.map((unit) => unit.code) as [
  PricingCode,
  ...PricingCode[],
];

export type YieldMeasureUnit = PricingCode;

export type ReceiveUnitOption = YieldMeasureUnit | ContainerUnit;

/**
 * The only unit catalog. Pricing groups and the receive picker both read this.
 * Swap the body when units move into the database.
 */
export function unitCatalog(): readonly UnitDefinition[] {
  return [
    ...PRICING_UNIT_CATALOG,
    ...CONTAINER_UNITS.map((code) => defineUnit(code, 'container', Number.NaN)),
  ];
}

const PRICING_GROUP_LABEL = { weight: 'Weight', volume: 'Volume', count: 'Count' } as const;

/** Unit and Split INTO options. Call this from the picker; do not copy the codes. */
export function pricingUnitGroups(): ReadonlyArray<{
  label: string;
  options: ReadonlyArray<{ value: YieldMeasureUnit; label: string }>;
}> {
  return (['weight', 'volume', 'count'] as const).map((dimension) => ({
    label: PRICING_GROUP_LABEL[dimension],
    options: unitCatalog()
      .filter((unit) => unit.dimension === dimension)
      .map((unit) => ({ value: unit.code as YieldMeasureUnit, label: unit.label })),
  }));
}

/** Receive line options: pricing units, plus case, plus container kinds. */
export function receiveUnitOptions(): readonly ReceiveUnitOption[] {
  const seen = new Set<string>();
  const options: ReceiveUnitOption[] = [];
  const add = (code: string) => {
    if (seen.has(code)) return;
    seen.add(code);
    options.push(code as ReceiveUnitOption);
  };
  for (const unit of unitCatalog()) {
    if (unit.dimension !== 'container') add(unit.code);
  }
  add('case');
  for (const code of CONTAINER_UNITS) add(code);
  return options;
}

export function isReceivePickerUnit(value: string | null | undefined): value is ReceiveUnitOption {
  return receiveUnitOptions().some((unit) => unit === value);
}

export function isReceiveContainer(unit: string): unit is 'case' | ContainerUnit {
  return unit === 'case' || (CONTAINER_UNITS as readonly string[]).includes(unit);
}

/** Printed words that are not catalog codes. */
const OCR_UNIT_SPELLINGS: Record<string, ReceiveUnitOption> = {
  cases: 'case',
  cs: 'case',
  ea: 'each',
  pc: 'each',
  pcs: 'each',
  piece: 'each',
  pieces: 'each',
  unit: 'units',
  ct: 'each',
  count: 'each',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  kgs: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  gram: 'g',
  grams: 'g',
  liter: 'L',
  litre: 'L',
  liters: 'L',
  litres: 'L',
  milliliter: 'ml',
  millilitre: 'ml',
  milliliters: 'ml',
  millilitres: 'ml',
  bags: 'bag',
  bg: 'bag',
  boxes: 'box',
  bx: 'box',
  flats: 'flat',
  trays: 'tray',
  pails: 'pail',
  sack: 'case',
  sacks: 'case',
  sk: 'case',
  crate: 'case',
  crates: 'case',
  carton: 'case',
  cartons: 'case',
  ctn: 'case',
  pkg: 'case',
  pkgs: 'case',
  package: 'case',
  packages: 'case',
  tote: 'case',
  totes: 'case',
  bundle: 'case',
  bundles: 'case',
};

function normalizePrintedUnit(unit: string | undefined): string {
  return (unit ?? '').trim().toLowerCase().replace(/\.+$/g, '');
}

function quantityIsWhole(quantity: number | null | undefined): boolean {
  if (quantity == null) return true;
  return Number.isFinite(quantity) && Number.isInteger(quantity);
}

/**
 * Prefill for the receive-unit picker.
 * A catalog code or spelling wins. Any other container becomes case. Anything else becomes each.
 * A fractional container stays each, matching quantity kind.
 */
export function receiveUnitFromInvoiceUnit(
  unit: string | undefined,
  quantity?: number | null
): ReceiveUnitOption {
  const printed = normalizePrintedUnit(unit);
  const fromCatalog = unitCatalog().find(
    (entry) => entry.code.toLowerCase() === printed || entry.abbreviation.toLowerCase() === printed
  );
  const mapped = (fromCatalog?.code as ReceiveUnitOption | undefined) ?? OCR_UNIT_SPELLINGS[printed];
  if (mapped) {
    if (isReceiveContainer(mapped) && !quantityIsWhole(quantity)) return 'each';
    return mapped;
  }
  return quantityKindForInvoiceUnit(unit, undefined, quantity) === 'cases' ? 'case' : 'each';
}

function catalogEntry(code: string): UnitDefinition | undefined {
  return unitCatalog().find((unit) => unit.code === code);
}

export function isYieldMeasureUnit(value: string | null | undefined): value is YieldMeasureUnit {
  return YIELD_MEASURE_UNITS.some((unit) => unit === value);
}

export function measureKindOf(unit: string | null | undefined): MeasureKind | null {
  if (!unit) return null;
  const found = catalogEntry(unit);
  if (!found || found.dimension === 'container') return null;
  return found.dimension;
}

/**
 * Factor to multiply a quantity in `from` to express it in `to`.
 * Null when the units are different measure types, or the same type with no standard factor (bunch, case).
 */
export function conversionFactor(from: string, to: string): number | null {
  const left = catalogEntry(from);
  const right = catalogEntry(to);
  if (!left || !right || left.dimension === 'container' || right.dimension === 'container') return null;
  if (left.dimension !== right.dimension) return null;
  if (!Number.isFinite(left.factorToBase) || !Number.isFinite(right.factorToBase) || right.factorToBase === 0) {
    return null;
  }
  return left.factorToBase / right.factorToBase;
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
  const found = catalogEntry(unit);
  if (!found || found.dimension !== 'weight' || !Number.isFinite(found.factorToBase)) return null;
  return (quantity * found.factorToBase) / 1000;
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
