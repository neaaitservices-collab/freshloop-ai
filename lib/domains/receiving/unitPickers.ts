import type { UnitDimension } from '@prisma/client';

type CatalogPickerUnit = {
  name: string;
  abbreviation: string;
  dimension: UnitDimension;
};

export type UnitPickerOption = {
  value: string;
  label: string;
  dimension: UnitDimension;
};

function toPickerOptions(units: readonly CatalogPickerUnit[]): UnitPickerOption[] {
  return units.map((row) => ({
    value: row.abbreviation,
    label: `${row.name} (${row.abbreviation})`,
    dimension: row.dimension,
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