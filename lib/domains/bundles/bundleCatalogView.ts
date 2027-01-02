/**
 * FreshLoop Inventory catalog view for bundles.
 * Maps the GET /api/admin/bundles payload onto catalog cards. Bundles stay
 * outside product stock, valuation, counts, and ordering.
 */
import { fieldMatchesNeedle } from '@/lib/utils/searchNeedle';
import type { InventoryFilters } from '@/lib/domains/inventory/inventoryCatalog';

export type BundleCatalogComponent = {
  productId: string;
  name: string;
  quantity: number;
  unitType: string;
  unitCost: number | null;
};

export type BundleCatalogPayload = {
  id: string;
  name: string;
  bundleSku: string;
  bundlePrice: number;
  isActive: boolean;
  componentCount: number;
  linkedSquareMatchCount: number;
  costTotal: number | null;
  costIncomplete: boolean;
  components: BundleCatalogComponent[];
};

export type BundleCatalogCardView = {
  id: string;
  name: string;
  bundleSku: string;
  bundlePrice: number;
  isActive: boolean;
  partsSummary: string;
  costTotal: number | null;
  costIncomplete: boolean;
  marginPct: number | null;
  linked: boolean;
  squareChip: 'Square · Linked' | 'Square · Not linked';
};

const PARTS_SUMMARY_LIMIT = 3;
const DEFAULT_TARGET_MARGIN = 0.4;

/** Same parts-cost roll-up as FreshLoop bundle records: missing part cost is incomplete. */
export function rollUpBundlePartsCost(
  components: ReadonlyArray<{ quantity: number; unitCost: number | null }>
): { costTotal: number | null; costIncomplete: boolean } {
  let costTotal = 0;
  for (const component of components) {
    if (component.unitCost == null) {
      return { costTotal: null, costIncomplete: true };
    }
    costTotal += component.unitCost * component.quantity;
  }
  return { costTotal: Number(costTotal.toFixed(4)), costIncomplete: false };
}

export function formatBundlePartsSummary(
  components: ReadonlyArray<{ name: string; quantity: number }>,
  componentCount = components.length
): string {
  const shown = components.slice(0, PARTS_SUMMARY_LIMIT);
  const parts = shown.map((component) => `${component.name} ×${component.quantity}`);
  const hidden = Math.max(0, components.length - shown.length);
  const list = hidden > 0 ? `${parts.join(', ')}, +${hidden} more` : parts.join(', ');
  const noun = componentCount === 1 ? 'part' : 'parts';
  return list ? `${componentCount} ${noun} · ${list}` : `${componentCount} ${noun}`;
}

export function bundleCatalogMarginPct(
  bundlePrice: number,
  costTotal: number | null,
  costIncomplete: boolean
): number | null {
  if (costIncomplete || costTotal == null) return null;
  if (!Number.isFinite(bundlePrice) || bundlePrice <= 0) return null;
  const marginPct = ((bundlePrice - costTotal) / bundlePrice) * 100;
  return Number.isFinite(marginPct) ? marginPct : null;
}

export function bundleMarginBelowTarget(marginPct: number, targetMargin = DEFAULT_TARGET_MARGIN): boolean {
  return marginPct / 100 < targetMargin;
}

export function bundleMatchesSearch(
  bundle: Pick<BundleCatalogPayload, 'name' | 'bundleSku'>,
  query: string
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return fieldMatchesNeedle(bundle.name, needle) || fieldMatchesNeedle(bundle.bundleSku, needle);
}

/** Department, supplier, and stock filters hide the Bundles group. Search still matches name and SKU. */
export function bundleCatalogGroupHidden(filters: InventoryFilters, stockFilterActive = false): boolean {
  return (
    stockFilterActive ||
    filters.department !== 'ALL' ||
    filters.supplier !== 'ALL'
  );
}

export function toBundleCatalogCard(bundle: BundleCatalogPayload): BundleCatalogCardView {
  const rolled = rollUpBundlePartsCost(bundle.components);
  const costIncomplete = rolled.costIncomplete || bundle.costIncomplete;
  const costTotal = costIncomplete ? null : (rolled.costTotal ?? bundle.costTotal);
  const linked = bundle.linkedSquareMatchCount >= 1;
  return {
    id: bundle.id,
    name: bundle.name,
    bundleSku: bundle.bundleSku,
    bundlePrice: bundle.bundlePrice,
    isActive: bundle.isActive,
    partsSummary: formatBundlePartsSummary(bundle.components, bundle.componentCount),
    costTotal,
    costIncomplete,
    marginPct: bundleCatalogMarginPct(bundle.bundlePrice, costTotal, costIncomplete),
    linked,
    squareChip: linked ? 'Square · Linked' : 'Square · Not linked',
  };
}

export function bundleCatalogCards(
  bundles: readonly BundleCatalogPayload[],
  filters: InventoryFilters,
  stockFilterActive = false
): BundleCatalogCardView[] {
  if (bundleCatalogGroupHidden(filters, stockFilterActive)) return [];
  return bundles
    .filter((bundle) => bundleMatchesSearch(bundle, filters.query))
    .map(toBundleCatalogCard)
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}
