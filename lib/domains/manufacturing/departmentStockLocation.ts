import { Department, InventoryLocation } from '@prisma/client';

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
      return InventoryLocation.Main_Storage;
    default:
      return InventoryLocation.Kitchen_Prep;
  }
}