'use client';

import React, { useMemo, useState } from 'react';
import { useRole } from '@/components/auth/RoleProvider';
import { KitchenPrepTransferPanel } from '@/components/features/inventory/KitchenPrepTransferPanel';
import { ProductionOutputTransferPanel } from '@/components/features/inventory/ProductionOutputTransferPanel';
import { RetailFloorTransferPanel } from '@/components/features/inventory/RetailFloorTransferPanel';
import {
  defaultSubInventoryTab,
  kitchenPrepBalance,
  productionOutputBalance,
  retailFloorBalance,
  SUB_INVENTORY_TAB_LABELS,
  subInventoryTabsForRole,
  type SubInventoryTab,
} from '@/lib/domains/inventory/subInventoryView';
import type { PerformInventoryMove } from '@/components/features/inventory/SubInventoryTransferBar';
import type { PendingProductionTransferRow } from '@/lib/domains/inventory/productionDepartmentTransfers';
import type { StockLevel } from '@/lib/domains/inventory/stock';

export interface SubInventoryWorkspaceProps {
  levels: StockLevel[];
  loading?: boolean;
  /** Store pull window. Callers pass the saved value; there is no silent 3-day default. */
  pullDays: number;
  staffId?: string;
  query?: string;
  departmentFilter?: (row: StockLevel) => boolean;
  /** Retail tab: show only pull-flagged SKUs (action board). */
  retailPriorityOnly?: boolean;
  showRetailCatalog?: boolean;
  layoutVariant?: 'default' | 'operations';
  /** Controlled tab (e.g. operations metric cards). */
  activeTab?: SubInventoryTab;
  onActiveTabChange?: (tab: SubInventoryTab) => void;
  hideTabSwitcher?: boolean;
  listDensity?: 'default' | 'compact';
  onSuccess: (message: string, level: StockLevel) => void;
  onError: (message: string) => void;
  performMove?: PerformInventoryMove;
  initialPendingTransfers?: PendingProductionTransferRow[];
}

export function SubInventoryWorkspace({
  levels,
  loading,
  pullDays,
  staffId,
  query = '',
  departmentFilter,
  retailPriorityOnly = true,
  showRetailCatalog = true,
  layoutVariant = 'default',
  activeTab: activeTabProp,
  onActiveTabChange,
  hideTabSwitcher = false,
  listDensity = 'default',
  onSuccess,
  onError,
  performMove,
  initialPendingTransfers,
}: SubInventoryWorkspaceProps) {
  const [pendingTransfers, setPendingTransfers] = useState(
    initialPendingTransfers ?? []
  );
  const { activeUser } = useRole();
  const tabs = useMemo(
    () => subInventoryTabsForRole(activeUser?.role),
    [activeUser?.role]
  );
  const [internalTab, setInternalTab] = useState<SubInventoryTab>(() =>
    defaultSubInventoryTab(activeUser?.role)
  );

  const activeTab = activeTabProp ?? internalTab;
  const setActiveTab = (tab: SubInventoryTab) => {
    setInternalTab(tab);
    onActiveTabChange?.(tab);
  };

  const safeTab = tabs.includes(activeTab) ? activeTab : tabs[0] ?? 'retail_floor';

  if (loading) {
    return (
      <div className="space-y-2 rounded-2xl border border-slate-800 p-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-800/80" />
        ))}
      </div>
    );
  }

  return (
    <div className="min-w-0 w-full space-y-4">
      {!hideTabSwitcher && tabs.length > 1 ? (
        <div
          className="flex flex-wrap gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 p-1.5"
          role="tablist"
          aria-label="Sub-inventories"
        >
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={safeTab === tab}
              onClick={() => setActiveTab(tab)}
              className={`min-h-12 flex-1 min-w-[8rem] rounded-xl px-3 py-3 text-left text-xs font-bold transition sm:flex-none sm:min-w-[10rem] ${
                safeTab === tab
                  ? tab === 'retail_floor'
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40'
                    : tab === 'production_output'
                      ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-500/40'
                      : 'bg-amber-500/20 text-amber-100 ring-1 ring-amber-500/40'
                  : 'text-slate-400 hover:bg-slate-800/80'
              }`}
            >
              {SUB_INVENTORY_TAB_LABELS[tab]}
              <span className="mt-0.5 block font-mono text-[10px] opacity-80">
                {tab === 'retail_floor'
                  ? `${retailFloorBalance(levels).toFixed(1)} u on floor`
                  : tab === 'production_output'
                    ? `${productionOutputBalance(levels).toFixed(1)} u produced`
                    : `${kitchenPrepBalance(levels).toFixed(1)} u in prep`}
              </span>
            </button>
          ))}
        </div>
      ) : hideTabSwitcher ? null : (
        <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-500/90">
          Retail floor transfers
        </p>
      )}

      {(safeTab === 'retail_floor' || tabs.length === 1) && tabs.includes('retail_floor') ? (
        <>
          <RetailFloorTransferPanel
            levels={levels}
            pullDays={pullDays}
            staffId={staffId}
            priorityOnly={retailPriorityOnly}
            query={query}
            departmentFilter={departmentFilter}
            layoutVariant={layoutVariant}
            listDensity={listDensity}
            onSuccess={onSuccess}
            onError={onError}
            performMove={performMove}
          />
          {showRetailCatalog && retailPriorityOnly ? (
            <details className="group rounded-2xl border border-slate-800 bg-slate-950/60">
              <summary className="cursor-pointer list-none px-4 py-3 text-sm font-bold text-slate-300 marker:content-none">
                All floor stock (full catalog)
              </summary>
              <RetailFloorTransferPanel
                levels={levels}
                pullDays={pullDays}
                staffId={staffId}
                priorityOnly={false}
                query={query}
                departmentFilter={departmentFilter}
                compact
                layoutVariant={layoutVariant}
                listDensity={listDensity}
                onSuccess={onSuccess}
                onError={onError}
                performMove={performMove}
              />
            </details>
          ) : null}
        </>
      ) : null}

      {safeTab === 'kitchen_prep' && tabs.includes('kitchen_prep') ? (
        <KitchenPrepTransferPanel
          levels={levels}
          staffId={staffId}
          query={query}
          departmentFilter={departmentFilter}
          layoutVariant={layoutVariant}
          listDensity={listDensity}
          onSuccess={onSuccess}
          onError={onError}
          performMove={performMove}
        />
      ) : null}

      {safeTab === 'production_output' && tabs.includes('production_output') ? (
        <ProductionOutputTransferPanel
          levels={levels}
          staffId={staffId}
          query={query}
          departmentFilter={departmentFilter}
          layoutVariant={layoutVariant}
          listDensity={listDensity}
          onSuccess={onSuccess}
          onError={onError}
          performMove={performMove}
          pendingTransfers={pendingTransfers}
          onTransfersChange={setPendingTransfers}
        />
      ) : null}
    </div>
  );
}
