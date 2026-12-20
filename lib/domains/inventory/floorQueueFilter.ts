import {
  effectivePullDays,
  inShortDatedTransferQueue,
  type PullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import type { StockLevel } from '@/lib/domains/inventory/stock';

export type FloorQueueMode = 'priority' | 'nonPriority' | 'all';

function rowInShortDatedQueue(
  daysRemaining: number | null | undefined,
  pullSensitivityDays: number | null | undefined,
  storePullDays: PullSensitivityDays
): boolean {
  if (daysRemaining == null || !Number.isFinite(daysRemaining)) {
    return false;
  }
  return inShortDatedTransferQueue(
    daysRemaining,
    effectivePullDays(pullSensitivityDays, storePullDays)
  );
}

export function filterFloorQueueRows<
  T extends Pick<StockLevel, 'daysRemaining' | 'pullSensitivityDays'>,
>(rows: readonly T[], storePullDays: PullSensitivityDays, mode: FloorQueueMode): T[] {
  if (mode === 'all') {
    return [...rows];
  }
  if (mode === 'priority') {
    return rows.filter((row) =>
      rowInShortDatedQueue(row.daysRemaining, row.pullSensitivityDays, storePullDays)
    );
  }
  return rows.filter(
    (row) => !rowInShortDatedQueue(row.daysRemaining, row.pullSensitivityDays, storePullDays)
  );
}