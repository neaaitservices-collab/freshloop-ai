'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRole } from '@/components/auth/RoleProvider';
import { useStableNavRole } from '@/hooks/use-stable-nav-role';
import { InventoryFilterBar } from '@/components/features/inventory/InventoryFilterBar';
import { InventoryDataGrid } from '@/components/features/inventory/InventoryDataGrid';
import { ItemSettingsModal } from '@/components/features/inventory/ItemSettingsModal';
import { CatalogImportModal } from '@/components/features/inventory/CatalogImportModal';
import { Button } from '@/components/ui/Button';
import {
  applyInventoryFilters,
  EMPTY_INVENTORY_FILTERS,
  groupInventoryRows,
  inventoryFiltersAreDefault,
  replaceCatalogLevel,
  type InventoryFilters,
  type InventoryGroupBy,
  uniqueFilterOptions,
} from '@/lib/domains/inventory/inventoryCatalog';
import type { StockLevel, StockOverrideAudit } from '@/lib/domains/inventory/stock';
import { applyOptimisticStockCases } from '@/lib/domains/inventory/optimisticStock';
import {
  notifyInventoryUpdated,
  subscribeInventoryUpdated,
  type InventoryUpdatedDetail,
} from '@/lib/domains/inventory/inventoryMoveClient';
import { canOverrideInventoryStock } from '@/lib/auth/staffCapabilities';
import { useStorePullSensitivityDays } from '@/hooks/use-store-pull-sensitivity-days';
import {
  storePullSensitivityDaysSchema,
  type PullSensitivityDays,
} from '@/lib/domains/inventory/pullSensitivity';
import { dispatchSettingsUpdated } from '@/lib/domains/stats/settingsEvents';
import { isManager } from '@/lib/utils/roles';
import { CatalogDuplicateMergePanel } from '@/components/features/inventory/CatalogDuplicateMergePanel';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import { ExpandCollapseAllButton } from '@/components/ui/CollapsibleGroupList';
import {
  areAllGroupsOpen,
  collapseAll,
  expandAll,
  initialGroupState,
  syncGroupKeys,
  toggleGroup,
} from '@/lib/domains/ui/collapsibleGroups';
import { UnitCostConfirmRequiredError } from '@/lib/domains/receiving/catalogItemPricing';
import { OFFLINE_MUTATION_KIND } from '@/lib/offline/types';
import { patchJsonOrQueue } from '@/lib/offline/mutationClient';
import { createClientMutationId } from '@/lib/offline/queue';
import { InventoryCatalogPagination } from '@/components/features/inventory/InventoryCatalogPagination';
import { INVENTORY_CATALOG_PAGE_SIZE } from '@/lib/domains/inventory/levelsList';
import {
  fetchInventoryLevelsAll,
  fetchInventoryLevelsPage,
} from '@/lib/domains/inventory/fetchInventoryLevelsPage';

export function AdminInventoryWorkspace({
  levels: initialLevels,
  storePullDays = null,
}: {
  levels: StockLevel[] | null;
  storePullDays?: PullSensitivityDays | null;
}) {
  const loading = initialLevels === null;
  const pageSize = INVENTORY_CATALOG_PAGE_SIZE;
  const initialCatalogRef = useRef(initialLevels);
  const preferLocalSliceRef = useRef(
    Boolean(initialLevels && initialLevels.length > pageSize)
  );
  const [catalogOffset, setCatalogOffset] = useState(0);
  const [catalogTotal, setCatalogTotal] = useState(() => initialLevels?.length ?? 0);
  const [catalogPageLoading, setCatalogPageLoading] = useState(false);
  const [levels, setLevels] = useState<StockLevel[]>(() => initialLevels ?? []);
  const [filters, setFilters] = useState<InventoryFilters>(EMPTY_INVENTORY_FILTERS);
  const [groupBy, setGroupBy] = useState<InventoryGroupBy>('department');
  const [modalRow, setModalRow] = useState<StockLevel | null>(null);
  const [levelsRefreshError, setLevelsRefreshError] = useState<string | null>(null);
  const [fullCatalog, setFullCatalog] = useState<StockLevel[] | null>(() => initialLevels ?? null);
  const fullCatalogLoadingRef = useRef(false);
  const [groupState, setGroupState] = useState(() => initialGroupState([], false));

  const router = useRouter();
  const {
    pullDays,
    ready: pullReady,
    failed: pullFailed,
    retry: retryPull,
  } = useStorePullSensitivityDays(storePullDays);
  const [savingPull, setSavingPull] = useState(false);
  const [pendingPullDays, setPendingPullDays] = useState<PullSensitivityDays | null>(null);
  const [pullError, setPullError] = useState<string | null>(null);
  const { activeUser } = useRole();
  const { role: stableRole } = useStableNavRole();
  const effectiveRole = activeUser?.role ?? stableRole;
  const canOverride = Boolean(
    effectiveRole && canOverrideInventoryStock(effectiveRole)
  );
  const canRemoveFromCatalog = effectiveRole === 'ADMIN';
  const isAdmin = effectiveRole === 'ADMIN';
  const canSetStorePull = effectiveRole != null && isManager(effectiveRole);
  const canImportCatalog = canSetStorePull;
  const [importOpen, setImportOpen] = useState(false);
  const shownPullDays = pendingPullDays ?? pullDays;

  const saveStorePull = async (days: PullSensitivityDays) => {
    if (savingPull || days === pullDays) return;
    setSavingPull(true);
    setPullError(null);
    setPendingPullDays(days);
    try {
      const read = await fetch('/api/admin/settings', { cache: 'no-store' });
      const current = (await read.json()) as {
        success?: boolean;
        error?: string;
        settings?: Record<string, unknown>;
      };
      if (!read.ok || !current.success || !current.settings) {
        setPullError(current.error || 'Pull window could not be loaded.');
        setPendingPullDays(null);
        return;
      }
      const response = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...current.settings, pullSensitivityDays: days }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        error?: string;
        settings?: Parameters<typeof dispatchSettingsUpdated>[0];
      };
      if (!response.ok || !json.success || !json.settings) {
        setPullError(json.error || 'Pull window could not be saved.');
        setPendingPullDays(null);
        return;
      }
      dispatchSettingsUpdated(json.settings);
      setPendingPullDays(null);
      router.refresh();
    } catch {
      setPullError('Pull window could not be saved.');
      setPendingPullDays(null);
    } finally {
      setSavingPull(false);
    }
  };

  useEffect(() => {
    if (!initialLevels) return;
    initialCatalogRef.current = initialLevels;
    setCatalogTotal(initialLevels.length);
    preferLocalSliceRef.current = initialLevels.length > pageSize;
    setCatalogOffset(0);
    setFullCatalog(initialLevels);
    if (groupBy === 'none' && initialLevels.length > pageSize) {
      setLevels(initialLevels.slice(0, pageSize));
    } else {
      setLevels(initialLevels);
    }
  }, [initialLevels, pageSize, groupBy]);

  const filtersActive = useMemo(() => !inventoryFiltersAreDefault(filters), [filters]);

  const ensureFullCatalog = useCallback(async (): Promise<StockLevel[]> => {
    if (fullCatalog && fullCatalog.length > 0) return fullCatalog;
    const cached = initialCatalogRef.current;
    if (cached && cached.length > 0) {
      setFullCatalog(cached);
      return cached;
    }
    if (fullCatalogLoadingRef.current) return fullCatalog ?? [];
    fullCatalogLoadingRef.current = true;
    try {
      const rows = await fetchInventoryLevelsAll();
      setFullCatalog(rows);
      initialCatalogRef.current = rows;
      setCatalogTotal(rows.length);
      return rows;
    } finally {
      fullCatalogLoadingRef.current = false;
    }
  }, [fullCatalog]);

  const loadCatalogPage = useCallback(
    async (offset: number, { useLocalSlice = false }: { useLocalSlice?: boolean } = {}) => {
      const full = initialCatalogRef.current;
      if (useLocalSlice && full && full.length > pageSize) {
        setCatalogTotal(full.length);
        setLevels(full.slice(offset, offset + pageSize));
        setCatalogOffset(offset);
        return;
      }
      preferLocalSliceRef.current = false;
      setCatalogPageLoading(true);
      try {
        const page = await fetchInventoryLevelsPage(pageSize, offset);
        setLevelsRefreshError(null);
        setLevels(page.levels);
        setCatalogTotal(page.total);
        setCatalogOffset(page.offset);
      } catch (err: unknown) {
        setLevelsRefreshError(
          err instanceof Error ? err.message : 'Network error — catalog may be out of date.'
        );
        console.error('[freshloop] AdminInventoryWorkspace paginated fetch', err);
      } finally {
        setCatalogPageLoading(false);
      }
    },
    [pageSize]
  );

  const prevFiltersActiveRef = useRef(filtersActive);

  useEffect(() => {
    if (groupBy !== 'none') return;
    if (!filtersActive) {
      if (prevFiltersActiveRef.current) {
        setCatalogOffset(0);
        void loadCatalogPage(0, { useLocalSlice: preferLocalSliceRef.current });
      }
      prevFiltersActiveRef.current = false;
      return;
    }
    prevFiltersActiveRef.current = true;
    let cancelled = false;
    void (async () => {
      const rows = await ensureFullCatalog();
      if (cancelled) return;
      const filtered = applyInventoryFilters(
        [...rows].sort((a, b) => a.name.localeCompare(b.name)),
        filters
      );
      setCatalogTotal(filtered.length);
      setCatalogOffset(0);
      setLevels(filtered.slice(0, pageSize));
    })();
    return () => {
      cancelled = true;
    };
  }, [filters, filtersActive, ensureFullCatalog, loadCatalogPage, pageSize, groupBy]);

  useEffect(() => {
    if (groupBy === 'none') return;
    let cancelled = false;
    void fetchInventoryLevelsAll()
      .then((rows) => {
        if (cancelled) return;
        setFullCatalog(rows);
        initialCatalogRef.current = rows;
        preferLocalSliceRef.current = rows.length > pageSize;
        setCatalogTotal(rows.length);
        setLevels(rows);
        setLevelsRefreshError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLevelsRefreshError(
          err instanceof Error ? err.message : 'Network error — catalog may be out of date.'
        );
      });
    return () => {
      cancelled = true;
    };
  }, [groupBy, pageSize]);

  const handleCatalogPageChange = useCallback(
    (nextOffset: number) => {
      if (filtersActive) {
        void ensureFullCatalog().then((rows) => {
          const filtered = applyInventoryFilters(
            [...rows].sort((a, b) => a.name.localeCompare(b.name)),
            filters
          );
          setCatalogTotal(filtered.length);
          setCatalogOffset(nextOffset);
          setLevels(filtered.slice(nextOffset, nextOffset + pageSize));
        });
        return;
      }
      void loadCatalogPage(nextOffset, { useLocalSlice: preferLocalSliceRef.current });
    },
    [filters, filtersActive, ensureFullCatalog, loadCatalogPage, pageSize]
  );

  useEffect(() => {
    const refreshLevelsFromApi = () => {
      if (groupBy !== 'none') {
        void fetchInventoryLevelsAll()
          .then((rows) => {
            setFullCatalog(rows);
            initialCatalogRef.current = rows;
            setCatalogTotal(rows.length);
            setLevels(rows);
            setLevelsRefreshError(null);
          })
          .catch((err: unknown) => {
            setLevelsRefreshError(
              err instanceof Error ? err.message : 'Network error — catalog may be out of date.'
            );
          });
        return;
      }
      if (filtersActive) {
        void fetchInventoryLevelsAll()
          .then((rows) => {
            setFullCatalog(rows);
            initialCatalogRef.current = rows;
            preferLocalSliceRef.current = rows.length > pageSize;
            const filtered = applyInventoryFilters(
              [...rows].sort((a, b) => a.name.localeCompare(b.name)),
              filters
            );
            const safeOffset = Math.min(catalogOffset, Math.max(0, filtered.length - pageSize));
            const offset = filtered.length === 0 ? 0 : safeOffset;
            setCatalogTotal(filtered.length);
            setCatalogOffset(offset);
            setLevels(filtered.slice(offset, offset + pageSize));
            setLevelsRefreshError(null);
          })
          .catch((err: unknown) => {
            setLevelsRefreshError(
              err instanceof Error ? err.message : 'Network error — catalog may be out of date.'
            );
          });
        return;
      }
      void loadCatalogPage(catalogOffset);
    };

    const refreshLevels = (detail?: InventoryUpdatedDetail) => {
      if (detail?.source === 'level-patch' && detail.level) {
        setLevels((current) => replaceCatalogLevel(current, detail.level!));
        setFullCatalog((current) =>
          current ? replaceCatalogLevel(current, detail.level!) : current
        );
        return;
      }
      refreshLevelsFromApi();
    };
    return subscribeInventoryUpdated(refreshLevels);
  }, [catalogOffset, filters, filtersActive, groupBy, loadCatalogPage, pageSize]);

  const catalog = useMemo(
    () => [...levels].sort((a, b) => a.name.localeCompare(b.name)),
    [levels]
  );

  const filterSource = useMemo(() => {
    const full = fullCatalog ?? initialCatalogRef.current;
    if (full && full.length > 0) return full;
    return catalog;
  }, [fullCatalog, catalog]);

  const filterOptions = useMemo(() => uniqueFilterOptions(filterSource), [filterSource]);
  const filtered = useMemo(() => applyInventoryFilters(catalog, filters), [catalog, filters]);
  const filteredTotal = useMemo(() => {
    if (!filtersActive) return catalogTotal;
    const full = fullCatalog ?? initialCatalogRef.current ?? catalog;
    return applyInventoryFilters(
      [...full].sort((a, b) => a.name.localeCompare(b.name)),
      filters
    ).length;
  }, [filters, filtersActive, fullCatalog, catalog, catalogTotal]);
  const groups = useMemo(() => groupInventoryRows(filtered, groupBy), [filtered, groupBy]);
  const groupingOn = groupBy !== 'none';
  const groupKeys = useMemo(
    () => groups.filter((group) => group.key !== 'all').map((group) => group.key),
    [groups]
  );
  const syncedGroupState = useMemo(
    () => syncGroupKeys(groupState, groupKeys),
    [groupState, groupKeys]
  );

  const patchLevel = (level: StockLevel) => {
    setLevels((current) => replaceCatalogLevel(current, level));
    setFullCatalog((current) => (current ? replaceCatalogLevel(current, level) : current));
    if (initialCatalogRef.current) {
      initialCatalogRef.current = replaceCatalogLevel(initialCatalogRef.current, level);
    }
    setModalRow((current) => (current?.productId === level.productId ? level : current));
  };

  return (
    <section className="min-w-0 space-y-4">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-300/90">Inventory catalog</p>
        <h2 className="mt-1 text-xl font-black tracking-tight text-white sm:text-2xl">Stock & margin control</h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">
          Full product catalog from the database. Items stay listed at zero stock. Admins can merge duplicate
          SKUs (same item, different invoice names) or remove a SKU from the catalog.
        </p>
        {canSetStorePull ? (
          <CollapsibleSection title="Store pull window" className="mt-4 max-w-xl" keepMounted>
            <label className="block max-w-xs text-xs font-bold text-slate-400">
              Store pull window
              {pullReady && shownPullDays != null ? (
                <select
                  id="store-pull-window"
                  value={shownPullDays}
                  disabled={savingPull}
                  aria-busy={savingPull}
                  onChange={(event) => {
                    const parsed = storePullSensitivityDaysSchema.safeParse(Number(event.target.value));
                    if (!parsed.success) return;
                    void saveStorePull(parsed.data);
                  }}
                  className="mt-1 w-full min-h-11 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100 disabled:opacity-60"
                >
                  <option value={2}>2 days (strict)</option>
                  <option value={3}>3 days (standard)</option>
                  <option value={4}>4 days (extended)</option>
                </select>
              ) : (
                <span className="mt-1 block text-sm font-semibold text-slate-500">
                  {pullReady ? 'Pull window unavailable.' : 'Loading pull window…'}
                  {pullFailed ? (
                    <button
                      type="button"
                      onClick={retryPull}
                      className="ml-2 font-bold text-emerald-300 underline-offset-2 hover:underline"
                    >
                      Retry
                    </button>
                  ) : null}
                </span>
              )}
              <span className="mt-1 block text-[11px] font-normal text-slate-500">
                Saved for this store. Clerks see the same window after reload. A per-SKU override still wins.
              </span>
            </label>
            {pullError ? (
              <p role="alert" className="mt-2 text-sm font-semibold text-rose-300">
                {pullError}
              </p>
            ) : null}
          </CollapsibleSection>
        ) : null}
      </div>

      {levelsRefreshError ? (
        <p className="rounded-xl border border-amber-900/50 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
          {levelsRefreshError}
        </p>
      ) : null}

      {isAdmin ? (
        <CollapsibleSection title="Duplicate SKU cleanup" keepMounted hideWhenEmpty>
          <CatalogDuplicateMergePanel
            onMerged={async () => {
            preferLocalSliceRef.current = false;
            try {
              const rows = await fetchInventoryLevelsAll();
              setFullCatalog(rows);
              initialCatalogRef.current = rows;
              setLevelsRefreshError(null);
              if (groupBy !== 'none') {
                setCatalogTotal(rows.length);
                setLevels(rows);
              } else if (filtersActive) {
                const filtered = applyInventoryFilters(
                  [...rows].sort((a, b) => a.name.localeCompare(b.name)),
                  filters
                );
                const offset = Math.min(catalogOffset, Math.max(0, filtered.length - pageSize));
                setCatalogTotal(filtered.length);
                setCatalogOffset(offset);
                setLevels(filtered.slice(offset, offset + pageSize));
              } else {
                setCatalogTotal(rows.length);
                void loadCatalogPage(catalogOffset);
              }
            } catch (err: unknown) {
              setLevelsRefreshError(
                err instanceof Error ? err.message : 'Could not refresh catalog after merge.'
              );
            }
          }}
          />
        </CollapsibleSection>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1">
        <InventoryFilterBar
          filters={filters}
          onChange={setFilters}
          groupBy={groupBy}
          onGroupBy={setGroupBy}
          options={filterOptions}
          resultCount={filtersActive ? filteredTotal : catalogTotal}
          onReset={() => setGroupBy('department')}
        />
        </div>
        {canImportCatalog ? (
          <Button type="button" variant="secondary" className="shrink-0" onClick={() => setImportOpen(true)}>
            Import catalog
          </Button>
        ) : null}
      </div>

      {groupBy === 'none' ? (
        <InventoryCatalogPagination
          offset={catalogOffset}
          pageSize={pageSize}
          total={catalogTotal}
          loading={loading || catalogPageLoading}
          onPageChange={handleCatalogPageChange}
        />
      ) : null}

      {groupingOn ? (
        <div className="flex justify-end">
          <ExpandCollapseAllButton
            allOpen={filtersActive || areAllGroupsOpen(syncedGroupState)}
            onExpandAll={() => setGroupState((current) => expandAll(syncGroupKeys(current, groupKeys)))}
            onCollapseAll={() => setGroupState((current) => collapseAll(syncGroupKeys(current, groupKeys)))}
          />
        </div>
      ) : null}

      <InventoryDataGrid
        groups={groups}
        loading={loading || catalogPageLoading}
        onSelect={setModalRow}
        autoExpand={filtersActive}
        groupState={syncedGroupState}
        onToggleGroup={(key) =>
          setGroupState((current) => toggleGroup(syncGroupKeys(current, groupKeys), key))
        }
        emptyLabel={
          !filtersActive && catalogTotal === 0
            ? 'No catalog SKUs yet. Receive product to add them. Sample items are not listed.'
            : 'No items match these filters. Try reset or receive product on Receive.'
        }
      />

      <ItemSettingsModal
        row={modalRow}
        open={modalRow !== null}
        storePullDays={pullDays}
        onClose={() => setModalRow(null)}
        canOverride={canOverride}
        canMergeProducts={effectiveRole === 'ADMIN' || effectiveRole === 'STORE_MANAGER'}
        canRemoveFromCatalog={canRemoveFromCatalog}
        onRemoveFromCatalog={async () => {
          if (!modalRow) return;
          const res = await fetch(
            `/api/inventory/levels?productId=${encodeURIComponent(modalRow.productId)}`,
            { method: 'DELETE' }
          );
          const json = await res.json();
          if (!res.ok || !json.success) {
            throw new Error(json.error || 'Could not remove item from catalog.');
          }
          setLevels((current) => current.filter((row) => row.productId !== modalRow.productId));
          setModalRow(null);
          notifyInventoryUpdated({
            productId: modalRow.productId,
          });
        }}
        onSaveMetadata={async (payload) => {
          if (!modalRow) throw new Error('No item selected.');
          const res = await fetch('/api/inventory/levels', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: modalRow.productId,
              ...(payload.name !== undefined ? { name: payload.name } : {}),
              ...(payload.barcode !== undefined ? { barcode: payload.barcode } : {}),
              department: payload.department,
              supplier: payload.supplier,
              origin: payload.origin || null,
              pullSensitivityDays: payload.pullSensitivityDays,
              ...(payload.rotationMode !== undefined ? { rotationMode: payload.rotationMode } : {}),
              ...(payload.clearRotationOverride ? { clearRotationOverride: true } : {}),
              ...(payload.clearShelfLifeOverride ? { clearShelfLifeOverride: true } : {}),
              parCases: payload.parCases,
            }),
          });
          let json: { success?: boolean; error?: string; level?: StockLevel } = {};
          try {
            json = (await res.json()) as typeof json;
          } catch {
            throw new Error(
              res.ok
                ? 'Metadata save returned an unreadable response.'
                : `Could not save metadata (${res.status}).`
            );
          }
          if (!res.ok || !json.success || !json.level) {
            throw new Error(
              json.error?.trim() || `Could not save metadata (${res.status}).`
            );
          }
          patchLevel(json.level);
          notifyInventoryUpdated({
            level: json.level,
            productId: modalRow.productId,
            source: 'level-patch',
          });
        }}
        onSaveCase={async (payload) => {
          if (!modalRow) return;
          const res = await fetch('/api/inventory/levels', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: modalRow.productId,
              packSize: payload.packSize,
              splitFactor: payload.splitFactor,
              yieldMultiplier: payload.multiplier,
              packMeasureUnit: payload.packMeasureUnit,
              yieldMeasureUnit: payload.yieldMeasureUnit,
              retailUnit: payload.retailUnit,
              retailPrice: payload.retailPrice,
              ...(payload.confirmUnitCostChange ? { confirmUnitCostChange: true } : {}),
              ...(payload.caseRetailPrice !== undefined
                ? { caseRetailPrice: payload.caseRetailPrice }
                : {}),
              caseCost: payload.caseCost,
            }),
          });
          let json: {
            success?: boolean;
            error?: string;
            confirmRequired?: boolean;
            level?: StockLevel;
          } = {};
          try {
            json = (await res.json()) as typeof json;
          } catch {
            throw new Error(
              res.ok
                ? 'Pricing save returned an unreadable response.'
                : `Could not save pricing (${res.status}).`
            );
          }
          if (res.status === 409 && json.confirmRequired) {
            throw new UnitCostConfirmRequiredError(
              json.error || 'Unit cost changes by more than 50%. Confirm to save this price.'
            );
          }
          if (!res.ok || !json.success) throw new Error(json.error || 'Could not save case.');
          const level = json.level as StockLevel;
          patchLevel(level);
          notifyInventoryUpdated({
            level,
            productId: modalRow.productId,
            source: 'level-patch',
          });
          router.refresh();
          return level;
        }}
        onUpdatePhysicalCount={async (cases) => {
          if (!modalRow) throw new Error('No item selected.');
          const snapshot = modalRow;
          patchLevel(applyOptimisticStockCases(snapshot, cases));
          const clientMutationId = createClientMutationId();
          const result = await patchJsonOrQueue<{
            success: boolean;
            level?: StockLevel;
            audit?: StockOverrideAudit;
            error?: string;
          }>({
            kind: OFFLINE_MUTATION_KIND.STOCK_COUNT,
            url: '/api/inventory/levels',
            label: `Count ${snapshot.name}`,
            body: {
              productId: snapshot.productId,
              casesOnHand: cases,
              clientMutationId,
            },
          });
          if (result.ok && result.offline) {
            notifyInventoryUpdated({
              productId: snapshot.productId,
              source: 'level-patch',
              skipStatsRefresh: true,
            });
            return null;
          }
          if (!result.ok) {
            patchLevel(snapshot);
            throw new Error(result.error || 'Stock could not be updated.');
          }
          const json = result.data;
          if (!json.success || !json.level) {
            patchLevel(snapshot);
            throw new Error(json.error || 'Stock could not be updated.');
          }
          patchLevel(json.level);
          notifyInventoryUpdated({
            level: json.level,
            productId: snapshot.productId,
            source: 'level-patch',
            skipStatsRefresh: true,
          });
          return json.audit ?? null;
        }}
      />

      <CatalogImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          preferLocalSliceRef.current = false;
          void loadCatalogPage(catalogOffset);
          void (async () => {
            try {
              const rows = await fetchInventoryLevelsAll();
              setFullCatalog(rows);
              initialCatalogRef.current = rows;
            } catch {
              /* keep partial refresh */
            }
          })();
          notifyInventoryUpdated({ source: 'level-patch' });
        }}
      />
    </section>
  );
}
