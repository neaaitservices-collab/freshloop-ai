/** Pilot #1 default location — interactive scope pins here when multi-store is off. */
export const PILOT_1_STORE_ID = '575a2b7c-3fa0-4aba-93f3-9dc48d9c1928';

export function pilotInteractiveStoreId(
  knownIds: ReadonlySet<string>,
  fallbackStoreId: string | null
): string | null {
  if (knownIds.has(PILOT_1_STORE_ID)) return PILOT_1_STORE_ID;
  return fallbackStoreId;
}