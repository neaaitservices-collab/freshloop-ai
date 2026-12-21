import { resolveDepartmentName } from '@/lib/domains/catalog/departmentLabels';
import { departmentBucket } from '@/lib/domains/executive/roiMath';
import { fromCents } from '@/lib/utils/money';

export interface NetSalesItemRow {
  productId: string;
  name: string;
  unitType: string | null;
  units: number;
  sales: number;
}

export interface NetSalesDepartmentRow {
  id: string;
  label: string;
  sales: number;
  items: NetSalesItemRow[];
}

export interface NetSalesBreakdown {
  totalSales: number;
  departments: NetSalesDepartmentRow[];
}

export interface NetSalesRawRow {
  department: string | null;
  kitchen: number;
  productId: string | null;
  productName: string | null;
  unitType: string | null;
  salesCents: number;
  units: number;
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

type DeptAcc = {
  label: string;
  salesCents: number;
  items: Map<
    string,
    { productId: string; name: string; unitType: string | null; salesCents: number; units: number }
  >;
};

function compareDepartments(
  a: { id: string; label: string; salesCents: number },
  b: { id: string; label: string; salesCents: number }
): number {
  if (b.salesCents !== a.salesCents) return b.salesCents - a.salesCents;
  const labelCmp = a.label.localeCompare(b.label, 'en', { sensitivity: 'base' });
  if (labelCmp !== 0) return labelCmp;
  return a.id.localeCompare(b.id, 'en', { sensitivity: 'base' });
}

function compareItems(
  a: { productId: string; name: string; salesCents: number; units: number },
  b: { productId: string; name: string; salesCents: number; units: number }
): number {
  if (b.salesCents !== a.salesCents) return b.salesCents - a.salesCents;
  if (b.units !== a.units) return b.units - a.units;
  const nameCmp = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (nameCmp !== 0) return nameCmp;
  return a.productId.localeCompare(b.productId, 'en', { sensitivity: 'base' });
}

export function buildNetSalesBreakdown(
  rows: readonly NetSalesRawRow[],
  names?: ReadonlyMap<string, string>
): NetSalesBreakdown {
  const byDept = new Map<string, DeptAcc>();

  for (const row of rows) {
    const salesCents = num(row.salesCents);
    const units = num(row.units);
    if (salesCents === 0 && units === 0) continue;

    const bucket = departmentBucket({
      fromLocation: num(row.kitchen) > 0 ? 'Kitchen_Prep' : 'Retail_Floor',
      referenceId: null,
      notes: null,
      department: row.department ?? '',
    });
    const liveLabel = resolveDepartmentName(row.department ?? '', names);
    const deptLabel = liveLabel || bucket.label;

    const dept =
      byDept.get(bucket.id) ??
      ({
        label: deptLabel,
        salesCents: 0,
        items: new Map(),
      } satisfies DeptAcc);
    dept.salesCents += salesCents;

    const productId = row.productId ?? 'unmapped';
    const itemName = row.productName?.trim() || 'Unmapped POS sales';
    const unitType = row.unitType ?? null;
    const item =
      dept.items.get(productId) ??
      ({
        productId,
        name: itemName,
        unitType,
        salesCents: 0,
        units: 0,
      } as const);
    const merged = {
      productId: item.productId,
      name: item.name,
      unitType: item.unitType ?? unitType,
      salesCents: item.salesCents + salesCents,
      units: item.units + units,
    };
    dept.items.set(productId, merged);
    byDept.set(bucket.id, dept);
  }

  let totalCents = 0;
  const built: Array<{ id: string; label: string; salesCents: number; items: NetSalesItemRow[] }> = [];

  for (const [id, dept] of byDept.entries()) {
    const itemRows: NetSalesItemRow[] = [...dept.items.values()]
      .filter((item) => !(item.salesCents === 0 && item.units === 0))
      .sort(compareItems)
      .map((item) => ({
        productId: item.productId,
        name: item.name,
        unitType: item.unitType,
        units: item.units,
        sales: fromCents(item.salesCents),
      }));

    if (itemRows.length === 0) continue;

    totalCents += dept.salesCents;
    built.push({
      id,
      label: dept.label,
      salesCents: dept.salesCents,
      items: itemRows,
    });
  }

  built.sort((a, b) => compareDepartments(a, b));

  return {
    totalSales: fromCents(totalCents),
    departments: built.map((dept) => ({
      id: dept.id,
      label: dept.label,
      sales: fromCents(dept.salesCents),
      items: dept.items,
    })),
  };
}

export function formatNetSalesUnits(units: number, unitType: string | null): string {
  const n = num(units);
  const whole = Number.isInteger(n);
  const body = whole ? String(n) : String(Number(n.toFixed(2)));
  switch (unitType) {
    case 'KG':
      return `${body} kg`;
    case 'LBS':
      return `${body} lb`;
    case 'LITER':
      return `${body} L`;
    case 'ML':
      return `${body} mL`;
    default:
      return body;
  }
}

function readItemRow(value: unknown): NetSalesItemRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const productId = typeof row.productId === 'string' ? row.productId : '';
  const name = typeof row.name === 'string' ? row.name : '';
  const unitType = row.unitType == null ? null : typeof row.unitType === 'string' ? row.unitType : null;
  const units = Number(row.units);
  const sales = Number(row.sales);
  if (!productId || !name || !Number.isFinite(units) || !Number.isFinite(sales)) return null;
  return { productId, name, unitType, units, sales };
}

function readDepartmentRow(value: unknown): NetSalesDepartmentRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === 'string' ? row.id : '';
  const label = typeof row.label === 'string' ? row.label : '';
  const sales = Number(row.sales);
  if (!id || !label || !Number.isFinite(sales)) return null;
  const items = Array.isArray(row.items)
    ? row.items.map(readItemRow).filter((item): item is NetSalesItemRow => item != null)
    : [];
  return { id, label, sales, items };
}

export function readNetSalesBreakdown(value: unknown): NetSalesBreakdown | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const totalSales = Number(row.totalSales);
  if (!Number.isFinite(totalSales)) return null;
  const departments = Array.isArray(row.departments)
    ? row.departments.map(readDepartmentRow).filter((dept): dept is NetSalesDepartmentRow => dept != null)
    : null;
  if (departments == null) return null;
  return { totalSales, departments };
}