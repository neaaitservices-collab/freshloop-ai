'use client';

import React, { useMemo } from 'react';
import { PackageCheck } from 'lucide-react';
import { SubInventoryTransferList } from '@/components/features/inventory/SubInventoryTransferList';
import type { PerformInventoryMove } from '@/components/features/inventory/SubInventoryTransferBar';
import { filterProductionOutputLevels } from '@/lib/domains/inventory/subInventoryView';
import { ProductionDepartmentSendControl } from '@/components/features/inventory/ProductionDepartmentSendControl';
import type { PendingProductionTransferRow } from '@/lib/domains/inventory/productionDepartmentTransfers';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { fieldMatchesNeedle } from '@/lib/utils/searchNeedle';

export interface ProductionOutputTransferPanelProps {
  levels: StockLevel[];
  staffId?: string;
  query?: string;
  compact?: boolean;
  layoutVariant?: 'default' | 'operations';
  listDensity?: 'default' | 'compact';
  onSuccess: (message: string, level: StockLevel) => void;
  onError: (message: string) => void;
  departmentFilter?: (row: StockLevel) => boolean;
  performMove?: PerformInventoryMove;
  pendingTransfers?: PendingProductionTransferRow[];
  onTransfersChange?: (rows: PendingProductionTransferRow[]) => void;
}

export function ProductionOutputTransferPanel({
  levels,
  staffId,
  query = '',
  compact,
  layoutVariant = 'default',
  listDensity = 'default',
  onSuccess,
  onError,
  departmentFilter,
  performMove,
  pendingTransfers,
  onTransfersChange,
}: ProductionOutputTransferPanelProps) {
  const operations = layoutVariant === 'operations';
  const rows = useMemo(() => {
    let list = filterProductionOutputLevels(levels);
    if (departmentFilter) list = list.filter(departmentFilter);
    const needle = query.trim().toLowerCase();
    if (needle) {
      list = list.filter(
        (row) =>
          fieldMatchesNeedle(row.name, needle) ||
          fieldMatchesNeedle(row.supplier, needle) ||
          fieldMatchesNeedle(row.department, needle)
      );
    }
    return list.sort(
      (a, b) => (b.productionQty ?? 0) - (a.productionQty ?? 0) || a.name.localeCompare(b.name)
    );
  }, [levels, query, departmentFilter]);

  return (
    <div
      className={
        operations
          ? 'min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/50'
          : 'overflow-hidden rounded-2xl border border-cyan-900/40 bg-slate-950/80'
      }
    >
      <div
        className={
          listDensity === 'compact'
            ? 'flex items-center gap-2 border-b border-slate-800 px-3 py-2'
            : 'flex items-center gap-2 border-b border-slate-800 px-4 py-3'
        }
      >
        <PackageCheck className="h-4 w-4 text-cyan-400" />
        <div>
          <h3 className="text-xs font-black text-white sm:text-sm">Production stock</h3>
          {listDensity !== 'compact' ? (
            <p className="text-xs text-slate-400">
              Finished recipe output — move to retail floor or log waste.
            </p>
          ) : null}
        </div>
        <span className="ml-auto rounded-full border border-cyan-500/30 bg-cyan-950/50 px-2.5 py-0.5 text-xs font-bold text-cyan-200">
          {rows.length} SKUs
        </span>
      </div>
      <SubInventoryTransferList
        rows={rows}
        location="production_output"
        staffId={staffId}
        compact={compact}
        layoutVariant={layoutVariant}
        listDensity={listDensity}
        performMove={performMove}
        emptyMessage="No finished production stock — execute a recipe batch to credit production inventory."
        onSuccess={onSuccess}
        onError={onError}
      />
      {pendingTransfers && onTransfersChange ? (
        <ProductionDepartmentSendControl
          rows={rows}
          pendingTransfers={pendingTransfers}
          onTransfersChange={onTransfersChange}
          onError={onError}
          onSuccess={onSuccess}
        />
      ) : null}
    </div>
  );
}
