import type { InventoryLocation } from '@prisma/client';

/** Names that are not the enum value with underscores turned into spaces. */
const LOCATION_NAMES: Partial<Record<InventoryLocation, string>> = {
  Deli_Grab_N_Go: 'Deli Grab & Go',
};

/** Staff-facing ledger location. Enum values stay unchanged. */
export function ledgerLocationName(location: InventoryLocation): string {
  return LOCATION_NAMES[location] ?? location.replaceAll('_', ' ');
}
