'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { useRole } from '@/components/auth/RoleProvider';
import { ProductionOutputTransferPanel } from '@/components/features/inventory/ProductionOutputTransferPanel';
import { RetailFloorTransferPanel } from '@/components/features/inventory/RetailFloorTransferPanel';
import { useStorePullSensitivityDays } from '@/hooks/use-store-pull-sensitivity-days';
import type { PullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import { SetBundlesListPanel } from '@/components/features/pricing/SetBundlesListPanel';
import { PageMain } from '@/components/ui/layout';
import { canViewSetBundlePromos } from '@/lib/auth/staffCapabilities';
import { Toast } from '@/components/ui/Toast';
import {
  STOCK_REFRESH_ERROR,
  STOCK_REFRESH_NETWORK_ERROR,
  listLoadFailure,
} from '@/lib/domains/http/clientLoadFailure';
import { IncomingProductionTransfersPanel } from '@/components/features/inventory/IncomingProductionTransfersPanel';
import { matchesRowDepartment } from '@/lib/domains/inventory/floorDepartmentBreakdown';
import { matchesStoredDepartment } from '@/lib/domains/inventory/inventoryCatalog';
import type { PendingProductionTransferRow } from '@/lib/domains/inventory/productionDepartmentTransfers';
import { applyStockLevelPatch } from '@/lib/domains/inventory/subInventoryView';
import { useDepartmentOptions } from '@/hooks/use-department-options';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import { useOptimisticInventoryLevels } from '@/hooks/use-optimistic-inventory-levels';
import { subscribeInventoryUpdated } from '@/lib/domains/inventory/inventoryEvents';

export function FloorTransferPage({
  levels: initialLevels,
  storePullDays,
  initialPendingTransfers,
}: {
  levels: StockLevel[] | null;
  storePullDays: PullSensitivityDays;
  initialPendingTransfers?: PendingProductionTransferRow[];
}) {
  const loading = initialLevels === null;
  const router = useRouter();
  const { levels, performMove, setLevels } = useOptimisticInventoryLevels(initialLevels);
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState<string>('ALL');
  const departmentOptions = useDepartmentOptions();
  const { pullDays } = useStorePullSensitivityDays(storePullDays);
  const windowDays = pullDays ?? storePullDays;
  const [toast, setToast] = useState<{ text: string; kitchen?: boolean } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [pendingTransfers, setPendingTransfers] = useState(
    initialPendingTransfers ?? []
  );
  const { activeUser } = useRole();

  useEffect(() => {
    const sync = () => {
      void fetch(
        `/api/inventory/levels?includePosSales=1&salesDays=${encodeURIComponent(String(windowDays))}`,
        { cache: 'no-store' }
      )
        .then(async (response) => {
          const json = (await response.json().catch(() => null)) as {
            success?: boolean;
            error?: string;
            levels?: StockLevel[];
          } | null;
          const failure = listLoadFailure(response.ok, json, 'levels', STOCK_REFRESH_ERROR);
          if (failure || !json || !Array.isArray(json.levels)) {
            setRefreshError(failure ?? STOCK_REFRESH_ERROR);
            return;
          }
          setRefreshError(null);
          setLevels(json.levels);
        })
        .catch(() => {
          setRefreshError(STOCK_REFRESH_NETWORK_ERROR);
        });
    };
    return subscribeInventoryUpdated(() => sync());
  }, [setLevels, windowDays]);

  const departmentFilter = useCallback(
    (row: StockLevel) =>
      row.floorDepartmentKey
        ? matchesRowDepartment(row, department)
        : matchesStoredDepartment(row.department, department),
    [department]
  );

  const handleSuccess = (message: string) => {
    setErrorMessage(null);
    setToast({
      text: message,
      kitchen: /sent to production/i.test(message),
    });
    router.refresh();
  };

  return (
    <PageMain width="lg">
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-500/90">
            Retail floor · Clerk transfers
          </p>
          <h1 className="text-xl font-black text-slate-100 sm:text-2xl">Move shelf stock</h1>
          <p className="mt-1 max-w-lg text-xs text-slate-400">
            Send stock to production prep or log floor waste — choose amounts in lbs or units. Pull
            window is the store default set in{' '}
            <span className="font-semibold text-slate-300">Admin → Settings</span> or Inventory
            (currently ≤{windowDays} days left). A per-SKU override replaces that default.
          </p>
        </div>
      </div>

      {canViewSetBundlePromos(activeUser?.role) ? (
        <div className="mb-4">
          <SetBundlesListPanel readOnly collapsible defaultOpen={false} />
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-2">
        <select
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
          className="min-h-12 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-300"
        >
          <option value="ALL">All departments</option>
          {departmentOptions.map((dept) => (
            <option key={dept.code} value={dept.code}>
              {dept.name}
            </option>
          ))}
        </select>
        <label className="relative block min-h-12 flex-1 min-w-[12rem] sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search item…"
            className="h-full w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-200"
          />
        </label>
      </div>

      {refreshError ? (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-sm font-semibold text-rose-100"
        >
          {refreshError}
        </p>
      ) : null}

      {refreshError && levels.length === 0 ? null : loading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-800/80" />
          ))}
        </div>
      ) : (
        <>
          <details open className="rounded-2xl border border-slate-800 bg-slate-950/60">
            <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-slate-300">
              Short-Dated Action Queue
            </summary>
            <RetailFloorTransferPanel
              levels={levels}
              pullDays={windowDays}
              staffId={activeUser?.id}
              priorityOnly
              hideHeading
              query={query}
              departmentFilter={departmentFilter}
              layoutVariant="operations"
              performMove={performMove}
              onSuccess={handleSuccess}
              onError={setErrorMessage}
            />
          </details>
          <details open className="mt-4 rounded-2xl border border-slate-800 bg-slate-950/60">
            <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-slate-300">
              All floor items
            </summary>
            <RetailFloorTransferPanel
              levels={levels}
              pullDays={windowDays}
              staffId={activeUser?.id}
              priorityOnly={false}
              excludePriority
              query={query}
              departmentFilter={departmentFilter}
              compact
              layoutVariant="operations"
              performMove={performMove}
              onSuccess={handleSuccess}
              onError={setErrorMessage}
            />
          </details>
          <IncomingProductionTransfersPanel
            pendingTransfers={pendingTransfers}
            departmentFilter={department}
            onTransfersChange={setPendingTransfers}
            onLevelPatch={(level) => setLevels((cur) => applyStockLevelPatch(cur, level))}
            onSuccess={handleSuccess}
            onError={setErrorMessage}
          />
          <div className="mt-4">
            <ProductionOutputTransferPanel
              levels={levels}
              staffId={activeUser?.id}
              query={query}
              departmentFilter={departmentFilter}
              layoutVariant="operations"
              performMove={performMove}
              pendingTransfers={pendingTransfers}
              onTransfersChange={setPendingTransfers}
              onSuccess={handleSuccess}
              onError={setErrorMessage}
            />
          </div>
        </>
      )}

      <Toast
        message={errorMessage}
        onDismiss={() => setErrorMessage(null)}
        variant="destructive"
        dismissible
      />

      <Toast
        message={toast?.text ?? null}
        onDismiss={() => setToast(null)}
        variant="success"
        durationMs={4000}
        dismissible
      />
    </PageMain>
  );
}
