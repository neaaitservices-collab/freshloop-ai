import type { UnitDimension } from '@prisma/client';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';

export type UnitPickerOption = {
  value: string;
  label: string;
  dimension: UnitDimension;
};

function toPickerOptions(units: CatalogUnitRecord[]): UnitPickerOption[] {
  return units.map((row) => ({
    value: row.abbreviation,
    label: `${row.name} (${row.abbreviation})`,
    dimension: row.dimension,
  }));
}

export function pricingYieldUnitPickerOptions(units: CatalogUnitRecord[]): UnitPickerOption[] {
  return toPickerOptions(units);
}

export function receiveScreenUnitPickerOptions(units: CatalogUnitRecord[]): UnitPickerOption[] {
  return toPickerOptions(units);
}

export function invoiceLineUnitPickerOptions(units: CatalogUnitRecord[]): UnitPickerOption[] {
  return toPickerOptions(units);
}

export function assertUnitPickersAligned(units: CatalogUnitRecord[]): boolean {
  const a = pricingYieldUnitPickerOptions(units).map((row) => row.value).join('|');
  const b = receiveScreenUnitPickerOptions(units).map((row) => row.value).join('|');
  const c = invoiceLineUnitPickerOptions(units).map((row) => row.value).join('|');
  return a === b && b === c;
}