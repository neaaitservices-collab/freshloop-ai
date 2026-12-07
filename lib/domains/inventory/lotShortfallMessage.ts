import { InventoryLocation } from '@prisma/client';
import { ledgerLocationName } from '@/lib/domains/inventory/ledgerLocationName';

/** Store locations that can hold a balance the shortfall message may name. */
export const LOT_HOLDING_LOCATIONS: readonly InventoryLocation[] = [
  InventoryLocation.Main_Storage,
  InventoryLocation.Retail_Floor,
  InventoryLocation.Kitchen_Prep,
  InventoryLocation.Deli_Grab_N_Go,
];

export interface LocationOnHand {
  location: InventoryLocation;
  onHand: number;
}

function formatQty(value: number): string {
  const rounded = Number(value.toFixed(4));
  if (!Number.isFinite(rounded)) return '0';
  return String(rounded);
}

function elsewherePhrase(row: LocationOnHand): string {
  const qty = formatQty(row.onHand);
  const name = ledgerLocationName(row.location);
  if (row.location === InventoryLocation.Retail_Floor) {
    return `${qty} on ${name}`;
  }
  return `${qty} at ${name}`;
}

/**
 * Shortfall in the same ledger quantity the lot check already compared.
 * Names the short location and every other holding location that has a balance.
 */
const HOLDING_LOCATIONS = new Set<InventoryLocation>(LOT_HOLDING_LOCATIONS);

export function formatLotShortfallMessage(input: {
  short: number;
  location: InventoryLocation;
  elsewhere: readonly LocationOnHand[];
}): string {
  const byLocation = new Map<InventoryLocation, number>();
  for (const row of input.elsewhere) {
    if (row.location === input.location) continue;
    if (!HOLDING_LOCATIONS.has(row.location)) continue;
    if (!(row.onHand > 0.0001)) continue;
    byLocation.set(row.location, row.onHand);
  }

  const parts: string[] = [];
  for (const location of LOT_HOLDING_LOCATIONS) {
    const onHand = byLocation.get(location);
    if (onHand === undefined) continue;
    parts.push(elsewherePhrase({ location, onHand }));
  }

  const where = parts.length > 0 ? parts.join(', ') : 'no stock at other locations';
  return `Short ${formatQty(input.short)} at ${ledgerLocationName(input.location)}, ${where}`;
}
