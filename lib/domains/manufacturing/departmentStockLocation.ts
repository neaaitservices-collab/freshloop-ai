import { Department, InventoryLocation } from '@prisma/client';

export class ProductionOutputDepartmentError extends Error {
  readonly code = 'OUTPUT_NOT_DELI_KITCHEN';
  readonly statusCode = 422;

  constructor() {
    super('Production output must be a DELI_KITCHEN product before posting to deli stock.');
    this.name = 'ProductionOutputDepartmentError';
  }
}

export function assertDeliKitchenOutputProduct(department: Department): void {
  if (department !== Department.DELI_KITCHEN) {
    throw new ProductionOutputDepartmentError();
  }
}

/** Stock location where ingredients for a department are consumed during production. */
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
      return InventoryLocation.Main_Storage;
  }
}