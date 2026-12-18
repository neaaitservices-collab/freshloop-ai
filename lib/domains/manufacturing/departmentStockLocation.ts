import { Department, InventoryLocation } from '@prisma/client';
import { ledgerLocationName } from '@/lib/domains/inventory/ledgerLocationName';

const VALID_OUTPUT_DEPARTMENTS = new Set<Department>(Object.values(Department));

export class ProductionOutputDepartmentError extends Error {
  readonly code = 'INVALID_OUTPUT_DEPARTMENT';
  readonly statusCode = 422;

  constructor(department?: string) {
    super(
      department
        ? `Production output department "${department}" is not a valid catalog department.`
        : 'Production output must belong to a valid catalog department.'
    );
    this.name = 'ProductionOutputDepartmentError';
  }
}

export class DepartmentPrepLocationError extends Error {
  readonly code = 'NO_PREP_LOCATION';
  readonly statusCode = 422;

  constructor(department: string) {
    super(`Department "${department}" has no prep location.`);
    this.name = 'DepartmentPrepLocationError';
  }
}

/**
 * Validates that a recipe's finished catalog product belongs to a canonical catalog
 * department (`PRODUCE`, `DAIRY`, `BAKERY`, `PANTRY`, `DELI_KITCHEN`, `GROCERY`,
 * `BEER_ALCOHOL`). Produced units are credited to the Production sub-inventory bucket
 * regardless of catalog department.
 */
export function assertValidProductionOutputDepartment(department: Department): void {
  if (!VALID_OUTPUT_DEPARTMENTS.has(department)) {
    throw new ProductionOutputDepartmentError(String(department));
  }
}

/**
 * Default ledger bucket for a department (receiving backstock, transfers, waste routing).
 * Not used for batch ingredient consumption — see `batchConsumeLocationForDepartment`.
 */
export function inventoryLocationForDepartment(department: Department): InventoryLocation {
  switch (department) {
    case Department.DELI_KITCHEN:
    case Department.PRODUCE:
      return InventoryLocation.Kitchen_Prep;
    case Department.DAIRY:
    case Department.BAKERY:
    case Department.PANTRY:
    case Department.GROCERY:
    case Department.BEER_ALCOHOL:
    case Department.UNCATEGORIZED:
      return InventoryLocation.Main_Storage;
    default:
      throw new DepartmentPrepLocationError(String(department));
  }
}

/** Locations batch manufacturing reads for ingredient on-hand (always kitchen prep). */
export const BATCH_INGREDIENT_STOCK_LOCATIONS: readonly InventoryLocation[] = [
  InventoryLocation.Kitchen_Prep,
];

/** @deprecated Use {@link BATCH_INGREDIENT_STOCK_LOCATIONS} for catalog/BOM prep stock. */
export const DEPARTMENT_PREP_LOCATIONS: readonly InventoryLocation[] = BATCH_INGREDIENT_STOCK_LOCATIONS;

/** Ledger location where production batches consume ingredients, regardless of department. */
export function batchConsumeLocationForDepartment(department: Department): InventoryLocation {
  resolveDepartment(department);
  return InventoryLocation.Kitchen_Prep;
}

export function departmentPrepAvailability(
  department: Department | string | null | undefined,
  onHandByLocation: Partial<Record<InventoryLocation, number>>
): { location: InventoryLocation; locationName: string; onHand: number } {
  const location = batchConsumeLocationForDepartment(resolveDepartment(department));
  const raw = onHandByLocation[location];
  const numeric = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  return {
    location,
    locationName: ledgerLocationName(location),
    onHand: Number(Math.max(0, numeric).toFixed(4)),
  };
}

function resolveDepartment(department: Department | string | null | undefined): Department {
  switch (department) {
    case Department.PRODUCE:
    case Department.DAIRY:
    case Department.BAKERY:
    case Department.PANTRY:
    case Department.DELI_KITCHEN:
    case Department.GROCERY:
    case Department.BEER_ALCOHOL:
    case Department.UNCATEGORIZED:
      return department;
    case null:
    case undefined:
      return Department.PRODUCE;
    default: {
      const raw = String(department).trim();
      if (!raw) return Department.PRODUCE;
      throw new DepartmentPrepLocationError(raw);
    }
  }
}