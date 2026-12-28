'use client';

import React, { useMemo } from 'react';
import { Store } from 'lucide-react';
import {
  SubInventoryTransferList,
} from '@/components/features/inventory/SubInventoryTransferList';
import type { PerformInventoryMove } from '@/components/features/inventory/SubInventoryTransferBar';
import { filterFloorQueueRows } from '@/lib/domains/inventory/floorQueueFilter';
import { normalizePullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import { expandRowsByFloorDepartment } from '@/lib/domains/inventory/floorDepartmentBreakdown';
import { filterRetailFloorLevels } from '@/lib/domains/inventory/subInventoryView';
import { useRole } from '@/components/auth/RoleProvider';
import { canManageBundleDeals } from '@/lib/auth/staffCapabilities';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { fieldMatchesNeedle } from '@/lib/utils/searchNeedle';

export interface RetailFloorTransferPanelProps {
  levels: StockLevel[];
  /** Store pull window. Callers pass the saved value; there is no silent 3-day default. */
  pullDays: number;
  staffId?: string;
  /** When true, only short-dated / low / markdown items (floor action board). */
  priorityOnly?: boolean;
  /** When true, omit short-dated queue rows (complement of priorityOnly). */
  excludePriority?: boolean;
  department?: string;
  query?: string;
  compact?: boolean;
  layoutVariant?: 'default' | 'operations';
  listDensity?: 'default' | 'compact';
  onSuccess: (message: string, level: StockLevel) => void;
  onError: (message: string) => void;
  departmentFilter?: (row: StockLevel) => boolean;
  performMove?: PerformInventoryMove;
  hideHeading?: boolean;
}

export function RetailFloorTransferPanel({
  levels,
  pullDays,
  staffId,
  priorityOnly = false,
  excludePriority = false,
  query = '',
  compact,
  layoutVariant = 'default',
  listDensity = 'default',
  onSuccess,
  onError,
  departmentFilter,
  performMove,
  hideHeading = false,
}: RetailFloorTransferPanelProps) {
  const operations = layoutVariant === 'operations';
  const { activeUser } = useRole();
  const showBundleTools = canManageBundleDeals(activeUser?.role);
  const storeDays = normalizePullSensitivityDays(pullDays);
  const rows = useMemo(() => {
    let list = expandRowsByFloorDepartment(filterRetailFloorLevels(levels));
    if (departmentFilter) list = list.filter(departmentFilter);
    const needle = query.trim().toLowerCase();
    if (needle) {
      list = list.filter(
        (row) =>
          fieldMatchesNeedle(row.name, needle) ||
          fieldMatchesNeedle(row.supplier, needle) ||
          fieldMatchesNeedle(row.origin, needle)
      );
    }
    const queueMode = priorityOnly ? 'priority' : excludePriority ? 'nonPriority' : 'all';
    if (queueMode !== 'all') {
      list = filterFloorQueueRows(list, storeDays, queueMode);
    }
    return list.sort(
      (a, b) =>
        (priorityOnly ? a.daysRemaining - b.daysRemaining : 0) ||
        a.name.localeCompare(b.name)
    );
  }, [levels, priorityOnly, excludePriority, storeDays, query, departmentFilter]);

  return (
    <div
      className={
        operations
          ? 'min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/50'
          : 'overflow-hidden rounded-2xl border border-emerald-900/40 bg-slate-950/80'
      }
      data-store-pull-days={priorityOnly ? storeDays : undefined}
    >
      <div
        className={
          listDensity === 'compact'
            ? 'flex items-center gap-2 border-b border-slate-800 px-3 py-2'
            : 'flex items-center gap-2 border-b border-slate-800 px-4 py-3'
        }
      >
        <Store className="h-4 w-4 text-emerald-400" />
        <div>
          {hideHeading ? null : (
            <h3 className="text-xs font-black text-white sm:text-sm">
              {priorityOnly ? 'Short-Dated Action Queue' : 'Retail floor'}
            </h3>
          )}
          {listDensity !== 'compact' ? (
            <p className="text-[11px] text-slate-400">
              {priorityOnly
                ? showBundleTools
                  ? `Pull window ≤${storeDays} days. A per-SKU override replaces the store default. Swipe for quick moves; owner / store manager can open bundle calc.`
                  : `Pull window ≤${storeDays} days. A per-SKU override replaces the store default.`
                : 'Shelf stock — swipe on phone or use actions below each row.'}
            </p>
          ) : priorityOnly ? (
            <p className="text-[11px] text-slate-400">Pull window ≤{storeDays} days.</p>
          ) : null}
        </div>
        <span className="ml-auto rounded-full border border-emerald-500/30 bg-emerald-950/50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
          {rows.length} SKUs
        </span>
      </div>
      <SubInventoryTransferList
        rows={rows}
        location="retail_floor"
        pullDays={storeDays}
        staffId={staffId}
        compact={compact}
        layoutVariant={layoutVariant}
        listDensity={listDensity}
        actionQueue={priorityOnly}
        performMove={performMove}
        emptyMessage={
          priorityOnly
            ? 'Nothing flagged on the floor for this pull window.'
            : 'No retail floor stock to move.'
        }
        onSuccess={onSuccess}
        onError={onError}
      />
    </div>
  );
}
