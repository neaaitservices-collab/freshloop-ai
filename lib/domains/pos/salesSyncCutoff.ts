import type { PosSale } from '@/lib/domains/pos/types';

export function filterPosSalesBySyncFrom(
  sales: readonly PosSale[],
  salesSyncFrom: Date | null | undefined
): { kept: PosSale[]; skippedBeforeCutoff: number } {
  if (!salesSyncFrom) {
    return { kept: [...sales], skippedBeforeCutoff: 0 };
  }
  const cutoffMs = salesSyncFrom.getTime();
  let skippedBeforeCutoff = 0;
  const kept: PosSale[] = [];
  for (const sale of sales) {
    if (sale.soldAt.getTime() < cutoffMs) {
      skippedBeforeCutoff += 1;
    } else {
      kept.push(sale);
    }
  }
  return { kept, skippedBeforeCutoff };
}