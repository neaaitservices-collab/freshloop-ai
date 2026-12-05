import {
  listCatalogUnits,
  type CatalogUnitRecord,
} from '@/lib/domains/catalog/unitCatalog';
import {
  assertUnitPickersAligned,
  invoiceLineUnitPickerOptions,
  pricingYieldUnitPickerOptions,
  receiveScreenUnitPickerOptions,
  type UnitPickerOption,
} from '@/lib/domains/receiving/unitPickers';

export type { CatalogUnitRecord };
export type { UnitPickerOption };
export {
  assertUnitPickersAligned,
  invoiceLineUnitPickerOptions,
  pricingYieldUnitPickerOptions,
  receiveScreenUnitPickerOptions,
};

/** Yield / pack pickers share catalog abbreviations (no hardcoded RETAIL_UNITS list). */
export type RetailUnit = string;

const LEGACY_RETAIL_ALIASES: Record<string, string> = {
  units: 'each',
  unit: 'each',
  lbs: 'lb',
  lb: 'lb',
  quarts: 'L',
  quart: 'L',
};

let cachedActive: CatalogUnitRecord[] | null = null;
let cachedAt = 0;
const CACHE_MS = 60_000;

export function clearReceivingUnitsCache(): void {
  cachedActive = null;
  cachedAt = 0;
}

export async function loadReceivingUnitCatalog(): Promise<CatalogUnitRecord[]> {
  const now = Date.now();
  if (cachedActive && now - cachedAt < CACHE_MS) return cachedActive;
  cachedActive = await listCatalogUnits(false);
  cachedAt = now;
  return cachedActive;
}

export function normalizeRetailUnitAbbrev(
  value: string | undefined | null,
  units: CatalogUnitRecord[]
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
  units: CatalogUnitRecord[]
): string {
  const row = units.find((unit) => unit.abbreviation.toLowerCase() === abbrev.toLowerCase());
  return row?.abbreviation ?? abbrev;
}

export function retailUnitForUnitType(
  unitType: string,
  units: CatalogUnitRecord[]
): RetailUnit {
  if (unitType === 'LBS' || unitType === 'KG') return normalizeRetailUnitAbbrev('lb', units);
  if (unitType === 'LITER' || unitType === 'ML') return normalizeRetailUnitAbbrev('L', units);
  return normalizeRetailUnitAbbrev('each', units);
}