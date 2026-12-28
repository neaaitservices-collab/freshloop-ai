import type { Department } from '@prisma/client';
import type { StockLevel } from '@/lib/domains/inventory/stock';
export const FOOD_TRANSFER_DEPARTMENTS: Department[] = [
  'PRODUCE',
  'DAIRY',
  'BAKERY',
  'DELI_KITCHEN',
  'GROCERY',
  'PANTRY',
] as Department[];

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

export function matchesRowDepartment(row: StockLevel, selectedDepartment: string): boolean {
  if (selectedDepartment === 'ALL') return true;
  const selected = canonicalDepartmentCode(selectedDepartment);
  if (row.floorDepartmentKey) {
    return canonicalDepartmentCode(row.floorDepartmentKey) === selected;
  }
  return canonicalDepartmentCode(row.department) === selected;
}

export function expandRowsByFloorDepartment(rows: StockLevel[]): StockLevel[] {
  const out: StockLevel[] = [];
  for (const row of rows) {
    const breakdown = row.floorDepartmentBreakdown;
    if (!breakdown || breakdown.length === 0) {
      out.push(row);
      continue;
    }
    if (breakdown.length === 1) {
      const slice = breakdown[0];
      out.push({
        ...row,
        floorDepartmentKey: slice.department,
        floorDepartmentBreakdown: breakdown,
      });
      continue;
    }
    for (const slice of breakdown) {
      if (slice.qty <= 0) continue;
      out.push({
        ...row,
        onHand: slice.qty,
        floorDepartmentKey: slice.department,
        floorDepartmentBreakdown: [slice],
      });
    }
  }
  return out;
}