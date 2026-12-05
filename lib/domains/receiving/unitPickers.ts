import type { UnitDimension } from '@prisma/client';

type CatalogPickerUnit = {
  id?: string;
  name: string;
  abbreviation: string;
  dimension: UnitDimension;
};

export type UnitPickerOption = {
  /** Catalog abbreviation. This is the select value. */
  value: string;
  label: string;
  dimension: UnitDimension;
  /** Catalog row id, when the picker was built from catalog_units. */
  id?: string;
};

function toPickerOptions(units: readonly CatalogPickerUnit[]): UnitPickerOption[] {
  return units.map((row) => ({
    value: row.abbreviation,
    label: `${row.name} (${row.abbreviation})`,
    dimension: row.dimension,
    ...(row.id ? { id: row.id } : {}),
  }));
}

export function pricingYieldUnitPickerOptions(units: readonly CatalogPickerUnit[]): UnitPickerOption[] {
  return toPickerOptions(units);
}

export function receiveScreenUnitPickerOptions(units: readonly CatalogPickerUnit[]): UnitPickerOption[] {
  return toPickerOptions(units);
}

export function invoiceLineUnitPickerOptions(units: readonly CatalogPickerUnit[]): UnitPickerOption[] {
  return toPickerOptions(units);
}

export function assertUnitPickersAligned(units: readonly CatalogPickerUnit[]): boolean {
  const a = pricingYieldUnitPickerOptions(units).map((row) => row.value).join('|');
  const b = receiveScreenUnitPickerOptions(units).map((row) => row.value).join('|');
  const c = invoiceLineUnitPickerOptions(units).map((row) => row.value).join('|');
  return a === b && b === c;
}