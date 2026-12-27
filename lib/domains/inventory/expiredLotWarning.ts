import { isLotExpired } from '@/lib/domains/inventory/datedProductRotation';
import type { LotAllocation } from '@/lib/domains/inventory/lots';

export type ExpiredLotWarning = {
  lotId: string;
  productId?: string;
  qty: number;
  expirationDate: string | null;
};

/** Build additive warnings for lots consumed despite being past expiration. */
export function buildExpiredLotWarnings(
  allocations: readonly LotAllocation[],
  now: Date = new Date()
): ExpiredLotWarning[] {
  const warnings: ExpiredLotWarning[] = [];
  for (const row of allocations) {
    if (!isLotExpired({ expirationDate: row.expirationDate }, now)) continue;
    warnings.push({
      lotId: row.lotId,
      qty: row.qty,
      expirationDate: row.expirationDate ? row.expirationDate.toISOString() : null,
    });
  }
  return warnings;
}