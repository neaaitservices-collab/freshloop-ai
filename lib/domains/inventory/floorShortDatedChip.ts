import { filterFloorQueueRows } from '@/lib/domains/inventory/floorQueueFilter';
import {
  normalizePullSensitivityDays,
  type PullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import type { StockLevel } from '@/lib/domains/inventory/stock';

/** Count retail floor rows in the short-dated pull window (same rule as the priority queue). */
export function countShortDatedFloorRows(
  rows: Pick<StockLevel, 'daysRemaining' | 'pullSensitivityDays'>[],
  storePullDays: PullSensitivityDays | number
): number {
  const storeDays = normalizePullSensitivityDays(storePullDays);
  return filterFloorQueueRows(rows, storeDays, 'priority').length;
}