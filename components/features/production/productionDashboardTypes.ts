import type { ProductionMobileSection } from '@/components/features/production/ProductionMobileSectionNav';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import type { StoreScrapConfig, VolumetricScrapLoggedEvent } from '@/components/features/operations/VolumetricScrapForm';

export const RECIPE_CATALOG_FILTER_CATEGORIES = [
  'ALL',
  'Soup',
  'Panzanella',
  'Parfait',
  'Bakery',
] as const;

export type RecipeCatalogCategory = (typeof RECIPE_CATALOG_FILTER_CATEGORIES)[number];

export type ProductionDashboardMobileVisibility = {
  showMainColumn: boolean;
  showSidebar: boolean;
  showFloorTransfers: boolean;
  showRecipeCatalog: boolean;
  showScrapForm: boolean;
};

export function productionMobileVisibility(
  section: ProductionMobileSection
): ProductionDashboardMobileVisibility {
  if (section === 'floor') {
    return {
      showMainColumn: true,
      showSidebar: false,
      showFloorTransfers: true,
      showRecipeCatalog: false,
      showScrapForm: false,
    };
  }
  if (section === 'bom') {
    return {
      showMainColumn: true,
      showSidebar: false,
      showFloorTransfers: false,
      showRecipeCatalog: true,
      showScrapForm: false,
    };
  }
  return {
    showMainColumn: false,
    showSidebar: true,
    showFloorTransfers: false,
    showRecipeCatalog: false,
    showScrapForm: true,
  };
}

export type ProductionScrapRailProps = {
  scrapStoreConfig: StoreScrapConfig | undefined;
  totalBucketsLoggedToday: number;
  onLogScrapBuckets: (
    bucketsDelta: number,
    event: VolumetricScrapLoggedEvent
  ) => void | Promise<void>;
  onResetBuckets: () => void;
};

export type ProductionFloorRailProps = {
  pullDays: number;
  initialLevels: StockLevel[] | null;
  mobileFillViewport: boolean;
};
