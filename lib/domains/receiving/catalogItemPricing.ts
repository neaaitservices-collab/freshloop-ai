import { replaceCatalogLevel } from '@/lib/domains/inventory/inventoryCatalog';
import {
  perUnitFloorFromCaseFloor,
  sellableUnitsPerCase,
  unitFloorPriceForMarginPreset,
  type MarginMode,
} from '@/lib/domains/receiving/yieldPricing';
import { roundCad } from '@/lib/utils/money';

/** Parse currency input; empty → null, invalid → null. */
export function parseCatalogPriceInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function sellableCountForPack(packSize: number, splitFactor: number, multiplier = 1): number | null {
  const sellable = sellableUnitsPerCase(packSize, splitFactor, multiplier);
  return sellable > 0 ? sellable : null;
}

/**
 * Unit shelf $ from case shelf $.
 * Unit = case price ÷ sellable units per case (pack size ÷ split factor).
 */
export function formatUnitPriceFromCase(
  casePrice: number,
  packSize: number,
  splitFactor: number,
  multiplier = 1
): string {
  const unitVal = perUnitFloorFromCaseFloor(casePrice, packSize, splitFactor, multiplier);
  if (unitVal === null || !(unitVal > 0)) return '';
  return unitVal.toFixed(2);
}

/** Gross margin %: ((price − unitCost) / price) × 100. */
export function grossMarginPercent(floorPrice: number, unitCost: number): number | null {
  if (!(floorPrice > 0) || unitCost < 0) return null;
  return Number((((floorPrice - unitCost) / floorPrice) * 100).toFixed(2));
}

export function presetUnitFloorPrice(unitCost: number, mode: '35' | '40'): number | null {
  return unitFloorPriceForMarginPreset(unitCost, mode);
}

/** Margin presets set unit floor only — case price is never overwritten. */
/**
 * A typed custom floor stays on screen when the catalog row refreshes.
 * The case-derived price is only used before the user edits the custom floor.
 */
export function displayedCustomFloorAfterRefresh(input: {
  userEditedCustom: boolean;
  typedFloor: string;
  caseDerivedFloor: string;
}): string {
  if (input.userEditedCustom && input.typedFloor.trim() !== '') return input.typedFloor;
  return input.caseDerivedFloor;
}

/** Item settings floor and the catalog list after a custom price save, without a reload. */
export function syncCustomPriceSurfaces<T extends { productId: string; retailPrice: number | null }>(input: {
  rows: T[];
  saved: T;
  caseDerivedFloor: string;
}): { rows: T[]; settingsFloor: string } {
  const price = input.saved.retailPrice;
  const settingsFloor =
    price != null && price > 0
      ? displayedCustomFloorAfterRefresh({
          userEditedCustom: true,
          typedFloor: roundCad(price).toFixed(2),
          caseDerivedFloor: input.caseDerivedFloor,
        })
      : input.caseDerivedFloor;
  return {
    rows: replaceCatalogLevel(input.rows, input.saved),
    settingsFloor,
  };
}

export class UnitCostConfirmRequiredError extends Error {
  readonly confirmRequired = true;
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'UnitCostConfirmRequiredError';
  }
}

export function isUnitCostConfirmRequired(error: unknown): error is UnitCostConfirmRequiredError {
  return error instanceof UnitCostConfirmRequiredError && error.confirmRequired === true;
}

/**
 * First save omits confirmation. A 409 confirmRequired response prompts once,
 * then the same save is sent with confirmUnitCostChange.
 */
export async function saveCatalogPricing<T>(input: {
  save: (confirmUnitCostChange: boolean) => Promise<T>;
  confirm: (message: string) => boolean;
}): Promise<T> {
  try {
    return await input.save(false);
  } catch (error) {
    if (!isUnitCostConfirmRequired(error)) throw error;
    if (!input.confirm(error.message)) throw error;
    return input.save(true);
  }
}

export function applyPresetMarginToUnitPrice(input: {
  mode: Exclude<MarginMode, 'custom'>;
  unitCost: number;
}): string | null {
  if (input.mode !== '35' && input.mode !== '40') return null;
  if (!(input.unitCost >= 0)) return null;
  const perUnit = unitFloorPriceForMarginPreset(input.unitCost, input.mode);
  if (perUnit === null || !(perUnit > 0)) return null;
  return perUnit.toFixed(2);
}

/**
 * A prior receive cost can anchor the >8% price-jump guard only when it is a positive finite number.
 * A new product, a new supplier with nothing stored, and a prior cost of 0 or null are not a jump.
 * Catalog standardCost is not a prior receive cost.
 */
export function priceJumpGuardApplies(priorUnitCost: number | null | undefined): boolean {
  return typeof priorUnitCost === 'number' && Number.isFinite(priorUnitCost) && priorUnitCost > 0;
}

/** New catalog lines have no prior receive cost, even when another row shares the printed name. */
export function enforcePriceGuardForCommitLine(input: {
  createNew: boolean;
  priorReceiveCaseCost: number | null | undefined;
}): boolean {
  if (input.createNew) return false;
  return priceJumpGuardApplies(input.priorReceiveCaseCost);
}
