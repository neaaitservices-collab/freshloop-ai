import 'server-only';
import {
  listCatalogUnits,
  type CatalogUnitRecord,
} from '@/lib/domains/catalog/unitCatalog';

let cachedActive: CatalogUnitRecord[] | null = null;
let cachedAt = 0;
const CACHE_MS = 60_000;

export function clearReceivingUnitsCache(): void {
  cachedActive = null;
  cachedAt = 0;
}

export async function loadReceivingUnitCatalog(): Promise<CatalogUnitRecord[]> {
  const now = Date.now();
  if (cachedActive && now - cachedAt < CACHE_MS) return cachedActive;
  cachedActive = await listCatalogUnits(false);
  cachedAt = now;
  return cachedActive;
}
