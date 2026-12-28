import type { Department } from '@prisma/client';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import {
  expandRowsByFloorDepartment,
  matchesRowDepartment,
} from '@/lib/domains/inventory/floorDepartmentBreakdown';
import type { DepartmentType } from '@/lib/types';
import { fieldMatchesNeedle } from '@/lib/utils/searchNeedle';

export type InventoryGroupBy = 'none' | 'department' | 'supplier';

export interface InventoryFilters {
  query: string;
  department: string;
  category: string;
  productType: string;
  origin: string;
  supplier: string;
}

/** Same comparison as the catalog department select: stored department, not the product name. */
export function matchesStoredDepartment(stored: string, selected: string): boolean {
  return selected === 'ALL' || canonicalDepartmentCode(stored) === canonicalDepartmentCode(selected);
}

export const EMPTY_INVENTORY_FILTERS: InventoryFilters = {
  query: '',
  department: 'ALL',
  category: 'ALL',
  productType: 'ALL',
  origin: 'ALL',
  supplier: 'ALL',
};

/** Replace one catalog row in place so a saved price shows without a reload. */
export function replaceCatalogLevel<T extends { productId: string }>(rows: T[], level: T): T[] {
  return rows.map((row) => (row.productId === level.productId ? level : row));
}

export function inventoryFiltersAreDefault(filters: InventoryFilters): boolean {
  return (
    filters.query.trim() === '' &&
    filters.department === 'ALL' &&
    filters.category === 'ALL' &&
    filters.productType === 'ALL' &&
    filters.origin === 'ALL' &&
    filters.supplier === 'ALL'
  );
}

export const DEPARTMENT_LABELS = {
  PRODUCE: 'Produce',
  DAIRY: 'Dairy',
  BAKERY: 'Bakery',
  PANTRY: 'Pantry',
  DELI_KITCHEN: 'Deli / Production',
  GROCERY: 'Grocery',
  BEER_ALCOHOL: 'Beer & Alcohol',
  UNCATEGORIZED: 'Uncategorized',
} satisfies Record<Department, string>;

/** Every catalogue department, in label order. Prompts must use this list. */
export const CATALOG_DEPARTMENTS = Object.keys(DEPARTMENT_LABELS) as DepartmentType[];

/** Quoted department union for model prompts, one entry per Department enum value. */
export function departmentPromptUnion(): string {
  return CATALOG_DEPARTMENTS.map((code) => `"${code}"`).join(' | ');
}

export function departmentLabel(code: string): string {
  const canonical = canonicalDepartmentCode(code);
  if (canonical in DEPARTMENT_LABELS) return DEPARTMENT_LABELS[canonical as DepartmentType];
  return canonical.replace(/_/g, ' ');
}

const DEPARTMENT_LABEL_TO_CODE = (() => {
  const map = new Map<string, string>();
  for (const [code, label] of Object.entries(DEPARTMENT_LABELS)) {
    map.set(code.toLowerCase(), code);
    map.set(label.toLowerCase(), code);
    map.set(code.replace(/_/g, ' ').toLowerCase(), code);
  }
  return map;
})();

/**
 * One grouping key per catalogue department. Merges enum codes, labels (`Produce`),
 * stray whitespace, and common casing (`produce` → `PRODUCE`).
 */
export function canonicalDepartmentCode(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return 'PRODUCE';
  if (trimmed in DEPARTMENT_LABELS) return trimmed;
  const upper = trimmed.toUpperCase();
  if (upper in DEPARTMENT_LABELS) return upper;
  const byLabel = DEPARTMENT_LABEL_TO_CODE.get(trimmed.toLowerCase());
  if (byLabel) return byLabel;
  const underscored = upper
    .replace(/\s*\/\s*/g, '_')
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_');
  if (underscored in DEPARTMENT_LABELS) return underscored;
  return upper;
}

export function categoryForRow(row: StockLevel): string {
  return row.departmentName?.trim() || departmentLabel(row.department);
}

export function uniqueFilterOptions(levels: StockLevel[]) {
  const departments = new Set<string>();
  const categories = new Set<string>();
  const types = new Set<string>();
  const origins = new Set<string>();
  const suppliers = new Set<string>();

  for (const row of levels) {
    departments.add(canonicalDepartmentCode(row.department));
    categories.add(categoryForRow(row));
    types.add(row.productType);
    if (row.origin?.trim()) origins.add(row.origin.trim());
    suppliers.add(row.supplier);
  }

  const sort = (a: string, b: string) => a.localeCompare(b);
  return {
    departments: ['ALL', ...Array.from(departments).sort(sort)],
    categories: ['ALL', ...Array.from(categories).sort(sort)],
    productTypes: ['ALL', ...Array.from(types).sort(sort)],
    origins: ['ALL', ...Array.from(origins).sort(sort)],
    suppliers: ['ALL', ...Array.from(suppliers).sort(sort)],
  };
}

export function applyInventoryFilters(
  levels: StockLevel[],
  filters: InventoryFilters,
  opts?: { inStockOnly?: boolean }
): StockLevel[] {
  const needle = filters.query.trim().toLowerCase();
  const expanded = expandRowsByFloorDepartment(levels);
  return expanded.filter((row) => {
    if (opts?.inStockOnly && row.onHand <= 0) return false;
    if (!matchesRowDepartment(row, filters.department)) return false;
    if (filters.category !== 'ALL' && categoryForRow(row) !== filters.category) return false;
    if (filters.productType !== 'ALL' && row.productType !== filters.productType) return false;
    if (filters.origin !== 'ALL' && (row.origin?.trim() ?? '') !== filters.origin) return false;
    if (filters.supplier !== 'ALL' && row.supplier !== filters.supplier) return false;
    if (!needle) return true;
    return (
      fieldMatchesNeedle(row.name, needle) ||
      fieldMatchesNeedle(row.supplier, needle) ||
      fieldMatchesNeedle(row.origin, needle)
    );
  });
}

function departmentGroupIndex(code: string): number {
  const index = CATALOG_DEPARTMENTS.indexOf(code as DepartmentType);
  return index === -1 ? CATALOG_DEPARTMENTS.length : index;
}

export function groupInventoryRows(
  rows: StockLevel[],
  groupBy: InventoryGroupBy
): Array<{ key: string; label: string; rows: StockLevel[] }> {
  if (groupBy === 'none') {
    return [{ key: 'all', label: 'All items', rows }];
  }
  const sourceRows = groupBy === 'department' ? expandRowsByFloorDepartment(rows) : rows;
  const map = new Map<string, StockLevel[]>();
  for (const row of sourceRows) {
    const key =
      groupBy === 'supplier'
        ? row.supplier.trim() || 'Unassigned supplier'
        : groupBy === 'department'
          ? canonicalDepartmentCode(row.floorDepartmentKey ?? row.department)
          : 'all';
    const bucket = map.get(key) ?? [];
    bucket.push(row);
    map.set(key, bucket);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => {
      if (groupBy === 'department') {
        const rank = departmentGroupIndex(a) - departmentGroupIndex(b);
        if (rank !== 0) return rank;
      }
      return a.localeCompare(b);
    })
    .map(([key, groupRows]) => ({
      key,
      label:
        groupBy === 'department'
          ? (groupRows[0]?.departmentName?.trim() || departmentLabel(key))
          : groupBy === 'supplier'
            ? key
            : 'All items',
      rows: groupRows.sort((a, b) => a.name.localeCompare(b.name)),
    }));
}
