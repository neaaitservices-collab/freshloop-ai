import {
  CATALOG_DEPARTMENTS,
  DEPARTMENT_LABELS,
  canonicalDepartmentCode,
  departmentLabel,
} from '@/lib/domains/inventory/inventoryCatalog';
import type { DepartmentType } from '@/lib/types';

export const SUB_INVENTORY_OTHER_SECTION = 'OTHER';

export interface SubInventorySection<T> {
  key: string;
  label: string;
  rows: T[];
}

/**
 * Group an already-ordered floor or prep list by department.
 * Section order follows the catalog, then any unknown code, then Other.
 * Rows keep the order they arrived in.
 */
export function groupSubInventoryByDepartment<T extends { department?: string | null }>(
  rows: readonly T[],
  options?: { names?: ReadonlyMap<string, string>; order?: readonly string[] }
): SubInventorySection<T>[] {
  const labelFor = (code: string) =>
    options?.names?.get(code) ?? departmentLabel(code);
  const order = options?.order ?? [...CATALOG_DEPARTMENTS];
  const buckets = new Map<string, T[]>();
  for (const row of rows) {
    const key = sectionKey(row.department);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(row);
    else buckets.set(key, [row]);
  }

  const sections: SubInventorySection<T>[] = [];
  const inOrder = new Set(order);
  for (const code of order) {
    const group = buckets.get(code);
    if (!group || group.length === 0) continue;
    sections.push({ key: code, label: labelFor(code), rows: group });
  }

  const unknown = [...buckets.keys()].filter(
    (key) => key !== SUB_INVENTORY_OTHER_SECTION && !inOrder.has(key) && !isCatalogDepartment(key)
  );
  unknown.sort((a, b) => labelFor(a).localeCompare(labelFor(b)) || a.localeCompare(b));
  for (const key of unknown) {
    const group = buckets.get(key);
    if (!group || group.length === 0) continue;
    sections.push({ key, label: labelFor(key), rows: group });
  }

  const other = buckets.get(SUB_INVENTORY_OTHER_SECTION);
  if (other && other.length > 0) {
    sections.push({ key: SUB_INVENTORY_OTHER_SECTION, label: 'Other', rows: other });
  }
  return sections;
}

function isCatalogDepartment(code: string): code is DepartmentType {
  return (CATALOG_DEPARTMENTS as readonly string[]).includes(code);
}

function sectionKey(department: string | null | undefined): string {
  const trimmed = (department ?? '').trim();
  if (!trimmed) return SUB_INVENTORY_OTHER_SECTION;
  if (trimmed in DEPARTMENT_LABELS) return trimmed;
  const upper = trimmed.toUpperCase();
  if (upper in DEPARTMENT_LABELS) return upper;
  const canonical = canonicalDepartmentCode(trimmed);
  if (canonical in DEPARTMENT_LABELS) return canonical;
  return canonical;
}
