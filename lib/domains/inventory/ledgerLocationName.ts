import type { InventoryLocation } from '@prisma/client';

/** Staff-facing ledger location. Enum values stay unchanged. */
export function ledgerLocationName(location: InventoryLocation): string {
  return location.replaceAll('_', ' ');
}
