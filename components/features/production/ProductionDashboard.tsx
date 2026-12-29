'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2 } from 'lucide-react';
import { stashInvoiceForReceiving } from '@/lib/domains/receiving/receivingBridge';
import type { InvoiceOcrResult } from '@/lib/types';
import { useRole } from '@/components/auth/RoleProvider';
import { ProductionDashboardHeader } from '@/components/features/production/ProductionDashboardHeader';
import {
  ProductionActiveBomPanel,
  type ProductionActiveBomPrintHandle,
} from '@/components/features/production/ProductionActiveBomPanel';
import { ProductionDashboardSidebar } from '@/components/features/production/ProductionDashboardSidebar';
import { ProductionFloorTransfersSection } from '@/components/features/production/ProductionFloorTransfersSection';
import { ProductionRecipeCatalogSection } from '@/components/features/production/ProductionRecipeCatalogSection';
import { ProductionBatchKitchenSection } from '@/components/features/production/ProductionBatchKitchenSection';
import {
  productionMobileVisibility,
  type RecipeCatalogCategory,
} from '@/components/features/production/productionDashboardTypes';
import { PageMain } from '@/components/ui/layout';
import { PRODUCTION_DELI_LABEL_PRINT_ENABLED } from '@/components/features/production/productionFeatureFlags';
import {
  LazyDeliLabelModal,
  LazyDeliLabelRecipePickerModal,
  LazyInvoiceUploadModal,
  LazyManualRecipeCreatorModal,
  LazyRecipeProductionModal,
} from '@/components/modals/lazyModals';
import { useProductionWasteKpi } from '@/hooks/use-production-waste-kpi';
import { subscribeInventoryUpdated } from '@/lib/domains/inventory/inventoryEvents';
import { RecipeFusionResult } from '@/lib/types';
import {
  RECIPE_LOAD_ERROR,
  RECIPE_LOAD_NETWORK_ERROR,
  listLoadFailure,
} from '@/lib/domains/http/clientLoadFailure';
import { mapDbRecipeToFusionResult } from '@/lib/domains/manufacturing/mapDbRecipeToFusion';
import { manufacturingCatalogIsReadOnly } from '@/lib/domains/manufacturing/fallbackRecipes';
import type { KitchenRecipeDefinition } from '@/lib/domains/manufacturing/types';
import type { ProductionBootstrapData } from '@/lib/domains/manufacturing/productionBootstrap';
import type { PullSensitivityDays } from '@/lib/domains/inventory/pullSensitivity';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import {
  FRESHLOOP_SETTINGS_UPDATED,
  readSettingsUpdatedEvent,
} from '@/lib/domains/stats/settingsEvents';
import type { ProductionBatchExecutedSummary } from '@/components/features/recipes/RecipeProductionModal';
import { Toast } from '@/components/ui/Toast';
import { type ProductionMobileSection } from '@/components/features/production/ProductionMobileSectionNav';
import { cn } from '@/lib/utils/cn';
import {
  canEditProductionBom,
  canExecuteProductionBatch,
} from '@/lib/auth/staffCapabilities';
import {
  canCancelUnpostedProductionBatchSubject,
  canPostProductionBatchSubject,
  canVoidPostedProductionBatchSubject,
} from '@/lib/auth/productionBatchAccess';
function ProductionDashboardContent({
  storePullDays,
  initialBootstrap,
}: {
  storePullDays: PullSensitivityDays;
  initialBootstrap: ProductionBootstrapData | null;
}) {
  const router = useRouter();
  const catalogRef = useRef<HTMLDetailsElement>(null);
  const bomPrintRef = useRef<ProductionActiveBomPrintHandle>(null);

  const { activeUser } = useRole();
  const [manufacturingReadOnly, setManufacturingReadOnly] = useState(() =>
    manufacturingCatalogIsReadOnly(initialBootstrap?.manufacturingRecipes)
  );
  const roleSubject = activeUser
    ? { role: activeUser.role, extraRoles: activeUser.extraRoles ?? [] }
    : null;
  const canEditBom =
    Boolean(roleSubject && canEditProductionBom(activeUser?.role, roleSubject)) &&
    !manufacturingReadOnly;
  const canExecuteBom =
    Boolean(roleSubject && canExecuteProductionBatch(activeUser?.role, roleSubject)) &&
    !manufacturingReadOnly;
  const canReviewBatches =
    Boolean(roleSubject) &&
    (canPostProductionBatchSubject(roleSubject) ||
      canCancelUnpostedProductionBatchSubject(roleSubject) ||
      canVoidPostedProductionBatchSubject(roleSubject));
  const {
    wasteKpi,
    scrapStoreConfig,
    syncing,
    wasteKpiRefreshError,
    refreshWasteKpi,
    logVolumetricScrap,
    applyBootstrap,
  } = useProductionWasteKpi({ deferInitialFetch: true });

  const [recipes, setRecipes] = useState<RecipeFusionResult[]>(
    initialBootstrap?.recipes ?? []
  );
  const [savedRecipeCount, setSavedRecipeCount] = useState(
    initialBootstrap?.savedRecipeCount ?? 0
  );
  const [manufacturingCatalog, setManufacturingCatalog] = useState<
    KitchenRecipeDefinition[] | null
  >(initialBootstrap ? initialBootstrap.manufacturingRecipes : null);
  const [initialTransferLevels, setInitialTransferLevels] = useState<StockLevel[] | null>(
    initialBootstrap ? initialBootstrap.levelsSummary : null
  );
  const [selectedCategory, setSelectedCategory] = useState<RecipeCatalogCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [fusionError, setFusionError] = useState<string | null>(null);
  const [recipeLoadError, setRecipeLoadError] = useState<string | null>(null);
  const [scrapToast, setScrapToast] = useState<string | null>(null);

  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [isCreateRecipeModalOpen, setIsCreateRecipeModalOpen] = useState(false);
  const [editRecipeId, setEditRecipeId] = useState<string | null>(null);
  const [selectedDeliRecipe, setSelectedDeliRecipe] = useState<RecipeFusionResult | null>(null);
  const [labelPickerOpen, setLabelPickerOpen] = useState(false);
  const deliPrintQueueRef = useRef<RecipeFusionResult[]>([]);
  const [productionOpen, setProductionOpen] = useState(false);
  const [productionRecipeId, setProductionRecipeId] = useState<string | undefined>();
  const [batchToast, setBatchToast] = useState<string | null>(null);
  const [pullSensitivityDays, setPullSensitivityDays] = useState<PullSensitivityDays>(storePullDays);
  const [mobileSection, setMobileSection] = useState<ProductionMobileSection>('bom');
  const sectionVisibility = productionMobileVisibility(mobileSection);

  const fetchRecipes = useCallback(async () => {
    try {
      const bomRes = await fetch('/api/recipes', { cache: 'no-store' });
      const bomJson = (await bomRes.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        recipes?: Parameters<typeof mapDbRecipeToFusionResult>[0][];
      } | null;
      const failure = listLoadFailure(bomRes.ok, bomJson, 'recipes', RECIPE_LOAD_ERROR);
      if (failure || !bomJson || !Array.isArray(bomJson.recipes)) {
        setRecipeLoadError(failure ?? RECIPE_LOAD_ERROR);
        return;
      }
      setRecipeLoadError(null);
      setSavedRecipeCount(bomJson.recipes.length);
      setRecipes(bomJson.recipes.map(mapDbRecipeToFusionResult));
    } catch {
      setRecipeLoadError(RECIPE_LOAD_NETWORK_ERROR);
    }
  }, []);

  const refreshManufacturingCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/manufacturing', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        fallback?: boolean;
        readOnly?: boolean;
        recipes?: KitchenRecipeDefinition[];
      } | null;
      const nextCatalog = Array.isArray(json?.recipes) ? json.recipes : [];
      const flagged =
        json?.fallback === true ||
        json?.readOnly === true ||
        manufacturingCatalogIsReadOnly(nextCatalog);
      if (!res.ok || !json?.success || flagged) return;
      setManufacturingCatalog(nextCatalog);
      setManufacturingReadOnly(false);
    } catch {
      // Keep the catalog already on screen. The next open still has it.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (initialBootstrap?.wasteKpi && initialBootstrap.storeSettings) {
      applyBootstrap({
        wasteKpi: initialBootstrap.wasteKpi,
        storeSettings: initialBootstrap.storeSettings,
      });
    } else {
      void (async () => {
        try {
          const res = await fetch('/api/production/bootstrap', { cache: 'no-store' });
          const json = (await res.json().catch(() => null)) as
            | ({ success?: boolean } & Partial<ProductionBootstrapData>)
            | null;
          if (cancelled) return;
          if (res.ok && json?.success && json.wasteKpi && json.storeSettings) {
            setRecipeLoadError(null);
            setRecipes(Array.isArray(json.recipes) ? json.recipes : []);
            setSavedRecipeCount(
              typeof json.savedRecipeCount === 'number'
                ? json.savedRecipeCount
                : Array.isArray(json.recipes)
                  ? json.recipes.length
                  : 0
            );
            const nextCatalog = Array.isArray(json.manufacturingRecipes)
              ? json.manufacturingRecipes
              : [];
            setManufacturingCatalog(nextCatalog);
            setManufacturingReadOnly(manufacturingCatalogIsReadOnly(nextCatalog));
            setInitialTransferLevels(
              Array.isArray(json.levelsSummary) ? json.levelsSummary : []
            );
            const days = json.storeSettings.pullSensitivityDays;
            if (days === 2 || days === 3 || days === 4) setPullSensitivityDays(days);
            applyBootstrap({
              wasteKpi: json.wasteKpi,
              storeSettings: json.storeSettings,
            });
            return;
          }
          setRecipeLoadError(RECIPE_LOAD_ERROR);
        } catch {
          if (!cancelled) {
            setRecipeLoadError(RECIPE_LOAD_NETWORK_ERROR);
          }
        }
        if (cancelled) return;
        void fetchRecipes();
        void refreshWasteKpi(true);
      })();
    }

    const onSettings = (event: Event) => {
      const saved = readSettingsUpdatedEvent(event);
      const days = saved?.pullSensitivityDays;
      if (days === 2 || days === 3 || days === 4) setPullSensitivityDays(days);
    };
    window.addEventListener(FRESHLOOP_SETTINGS_UPDATED, onSettings);
    return () => {
      cancelled = true;
      window.removeEventListener(FRESHLOOP_SETTINGS_UPDATED, onSettings);
    };
  }, [applyBootstrap, fetchRecipes, initialBootstrap, refreshWasteKpi]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeInventoryUpdated((detail) => {
      if (detail?.source === 'level-patch') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void fetchRecipes();
        void refreshManufacturingCatalog();
      }, 350);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [fetchRecipes, refreshManufacturingCatalog]);

  const scrollToCatalog = useCallback(() => {
    if (catalogRef.current) {
      catalogRef.current.open = true;
      catalogRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleBulkPrintDeliLabels = useCallback((items: RecipeFusionResult[]) => {
    if (items.length === 0) return;
    deliPrintQueueRef.current = items.slice(1);
    setSelectedDeliRecipe(items[0] ?? null);
  }, []);

  const openRecipeEditor = useCallback((recipe: RecipeFusionResult) => {
    setEditRecipeId(recipe.id);
    setIsCreateRecipeModalOpen(true);
  }, []);

  const handlePrintLabelsRequest = useCallback(() => {
    const selected = bomPrintRef.current?.getSelectedRecipes() ?? [];
    if (selected.length > 0) {
      handleBulkPrintDeliLabels(selected);
      return;
    }
    setLabelPickerOpen(true);
  }, [handleBulkPrintDeliLabels]);

  return (
    <div className="flex min-h-screen flex-col bg-production-bg font-sans text-slate-100 selection:bg-emerald-500">
      {scrapToast ? (
        <div
          className="fixed bottom-20 left-3 right-3 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-emerald-400/50 bg-emerald-950/95 px-4 py-3 text-emerald-200 shadow-2xl backdrop-blur-xl sm:bottom-6 sm:left-auto sm:right-4"
          role="status"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" aria-hidden />
          <p className="text-xs font-bold text-white">{scrapToast}</p>
        </div>
      ) : null}

      <PageMain width="wide" className="relative w-full py-3 sm:py-5 sm:pb-8">
        <ProductionDashboardHeader
          mobileSection={mobileSection}
          onMobileSectionChange={setMobileSection}
          canEditBom={canEditBom}
          canExecuteBom={canExecuteBom}
          onNewBom={() => {
            setEditRecipeId(null);
            setIsCreateRecipeModalOpen(true);
          }}
          onExecuteBatch={() => {
            setProductionRecipeId(undefined);
            setProductionOpen(true);
          }}
          onScrollToCatalog={scrollToCatalog}
          onPrintLabels={
            PRODUCTION_DELI_LABEL_PRINT_ENABLED ? handlePrintLabelsRequest : undefined
          }
          labelPrintEnabled={PRODUCTION_DELI_LABEL_PRINT_ENABLED}
          syncing={syncing}
          wasteKpiRefreshError={wasteKpiRefreshError}
        />

        <div className="relative z-0 mt-4 grid grid-cols-1 gap-4 lg:mt-6 lg:grid-cols-3 lg:gap-6 lg:items-start">
          <div
            className={cn(
              'flex min-h-0 min-w-0 flex-col gap-4 overflow-hidden lg:col-span-2',
              !sectionVisibility.showMainColumn && 'hidden lg:flex'
            )}
          >
            <ProductionFloorTransfersSection
              pullDays={pullSensitivityDays}
              initialLevels={initialTransferLevels}
              initialPendingTransfers={initialBootstrap?.pendingDepartmentTransfers}
              mobileFillViewport={mobileSection === 'floor'}
              className={cn(!sectionVisibility.showFloorTransfers && 'hidden lg:block')}
            />

            <ProductionActiveBomPanel
              ref={bomPrintRef}
              recipes={recipes}
              initialManufacturingCatalog={manufacturingCatalog}
              canEditRecipes={canEditBom}
              onEditRecipe={openRecipeEditor}
              onPrintDeliLabel={
                PRODUCTION_DELI_LABEL_PRINT_ENABLED ? setSelectedDeliRecipe : undefined
              }
              onCreateBom={
                canEditBom
                  ? () => {
                      setEditRecipeId(null);
                      setIsCreateRecipeModalOpen(true);
                    }
                  : undefined
              }
              loadError={recipeLoadError}
              onManufacturingReadOnlyChange={setManufacturingReadOnly}
              className={cn(!sectionVisibility.showRecipeCatalog && 'hidden lg:block')}
            />

            <ProductionRecipeCatalogSection
              ref={catalogRef}
              savedRecipeCount={savedRecipeCount}
              recipes={recipes}
              loadError={recipeLoadError}
              selectedCategory={selectedCategory}
              onCategoryChange={setSelectedCategory}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              canExecuteBom={canExecuteBom}
              onOpenDeliModal={
                PRODUCTION_DELI_LABEL_PRINT_ENABLED ? setSelectedDeliRecipe : undefined
              }
              onExecuteBatch={(r) => {
                setProductionRecipeId(r.id);
                setProductionOpen(true);
              }}
              onEditRecipe={canEditBom ? openRecipeEditor : undefined}
              className={cn(!sectionVisibility.showRecipeCatalog && 'hidden lg:block')}
            />

            {canReviewBatches ? (
              <ProductionBatchKitchenSection
                recentBatchesOnly
                manufacturingCatalog={manufacturingCatalog}
                stockLevels={initialTransferLevels}
                canExecuteBom={canExecuteBom}
                className={cn(!sectionVisibility.showRecipeCatalog && 'hidden lg:block')}
              />
            ) : null}
          </div>

          <ProductionDashboardSidebar
            className={cn('lg:col-span-1', !sectionVisibility.showSidebar && 'hidden lg:flex')}
            scrapStoreConfig={scrapStoreConfig}
            totalBucketsLoggedToday={wasteKpi?.volumetricScrapBucketsCount ?? 0}
            showScrapForm={sectionVisibility.showScrapForm}
            onLogScrapBuckets={async (bucketsDelta, event) => {
              await logVolumetricScrap(bucketsDelta, event);
              setScrapToast(
                `Volumetric scrap: +${bucketsDelta} bucket(s) · ${event.estimatedWeightKg} kg · $${event.estimatedScrapCostValue.toFixed(2)}`
              );
              window.setTimeout(() => setScrapToast(null), 4000);
            }}
            onResetBuckets={() => void refreshWasteKpi(true)}
          />
        </div>
      </PageMain>

      <LazyInvoiceUploadModal
        isOpen={isInvoiceModalOpen}
        onClose={() => setIsInvoiceModalOpen(false)}
        onInvoiceImported={(result: InvoiceOcrResult) => {
          stashInvoiceForReceiving(result);
          setIsInvoiceModalOpen(false);
          router.push('/receive');
        }}
      />

      {PRODUCTION_DELI_LABEL_PRINT_ENABLED ? (
        <>
          <LazyDeliLabelModal
            isOpen={!!selectedDeliRecipe}
            onClose={() => {
              const next = deliPrintQueueRef.current.shift();
              if (next) {
                setSelectedDeliRecipe(next);
              } else {
                setSelectedDeliRecipe(null);
              }
            }}
            recipe={selectedDeliRecipe}
          />
          <LazyDeliLabelRecipePickerModal
            isOpen={labelPickerOpen}
            recipes={recipes}
            onClose={() => setLabelPickerOpen(false)}
            onConfirm={handleBulkPrintDeliLabels}
          />
        </>
      ) : null}

      <LazyManualRecipeCreatorModal
        isOpen={isCreateRecipeModalOpen}
        editRecipeId={editRecipeId}
        onClose={() => {
          setIsCreateRecipeModalOpen(false);
          setEditRecipeId(null);
        }}
        onRecipeCreated={() => {
          setBatchToast('Recipe created with Bill of Materials.');
          void fetchRecipes();
          void refreshManufacturingCatalog();
        }}
        onRecipeUpdated={() => {
          setBatchToast('Recipe updated.');
          void fetchRecipes();
          void refreshManufacturingCatalog();
        }}
      />

      <LazyRecipeProductionModal
        isOpen={productionOpen}
        initialRecipeId={productionRecipeId}
        catalog={manufacturingCatalog}
        onClose={() => setProductionOpen(false)}
        onBatchProduced={(summary: ProductionBatchExecutedSummary) => {
          setBatchToast(
            `Batch logged: +${summary.batchOutputQty} × ${summary.outputProductName} (Production Prep)`
          );
          void fetchRecipes();
          void refreshManufacturingCatalog();
        }}
        onBatchFailed={(message) => setFusionError(message)}
      />

      <Toast message={batchToast} onDismiss={() => setBatchToast(null)} variant="success" />
      <Toast message={fusionError} onDismiss={() => setFusionError(null)} variant="destructive" />
    </div>
  );
}

export function ProductionDashboard({
  storePullDays,
  initialBootstrap = null,
}: {
  storePullDays: PullSensitivityDays;
  initialBootstrap?: ProductionBootstrapData | null;
}) {
  return (
    <ProductionDashboardContent
      storePullDays={storePullDays}
      initialBootstrap={initialBootstrap}
    />
  );
}
