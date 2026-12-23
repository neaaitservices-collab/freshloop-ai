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

function compareLabel(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base' });
}

export function buildNetSalesBreakdown(
  rows: readonly NetSalesRawRow[],
  names?: ReadonlyMap<string, string>
): NetSalesBreakdown {
  const deptMap = new Map<
    string,
    {
      label: string;
      salesCents: number;
      items: Map<
        string,
        { name: string; unitType: string | null; salesCents: number; units: number }
      >;
    }
  >();

  let totalCents = 0;

  for (const row of rows) {
    const salesCents = Math.round(num(row.salesCents));
    const units = num(row.units);
    if (salesCents === 0 && units === 0) continue;

    const bucket = departmentBucket({
      fromLocation: num(row.kitchen) > 0 ? 'Kitchen_Prep' : 'Retail_Floor',
      referenceId: null,
      notes: null,
      department: row.department ?? '',
    });
    const liveLabel = resolveDepartmentName(row.department ?? '', names);
    const label = bucket.id === 'kitchen' ? bucket.label : liveLabel || bucket.label;

    const productId = row.productId ?? 'unmapped';
    const itemName = row.productName?.trim() || 'Unmapped POS sales';

    let dept = deptMap.get(bucket.id);
    if (!dept) {
      dept = { label, salesCents: 0, items: new Map() };
      deptMap.set(bucket.id, dept);
    } else if (!dept.label && label) {
      dept.label = label;
    }

    dept.salesCents += salesCents;
    totalCents += salesCents;

    const itemKey = productId;
    const existing = dept.items.get(itemKey);
    if (existing) {
      existing.salesCents += salesCents;
      existing.units += units;
      if (!existing.unitType && row.unitType) existing.unitType = row.unitType;
    } else {
      dept.items.set(itemKey, {
        name: itemName,
        unitType: row.unitType,
        salesCents,
        units,
      });
    }
  }

  const departments: NetSalesDepartmentRow[] = [];

  for (const [id, dept] of deptMap.entries()) {
    const items: NetSalesItemRow[] = [];
    for (const [productId, item] of dept.items.entries()) {
      if (item.salesCents === 0 && item.units === 0) continue;
      items.push({
        productId,
        name: item.name,
        unitType: item.unitType,
        units: item.units,
        sales: fromCents(item.salesCents),
      });
    }
    if (items.length === 0) continue;

    items.sort((a, b) => {
      if (b.sales !== a.sales) return b.sales - a.sales;
      if (b.units !== a.units) return b.units - a.units;
      const nameCmp = compareLabel(a.name, b.name);
      if (nameCmp !== 0) return nameCmp;
      return compareLabel(a.productId, b.productId);
    });

    departments.push({
      id,
      label: dept.label,
      sales: fromCents(dept.salesCents),
      items,
    });
  }

  departments.sort((a, b) => {
    if (b.sales !== a.sales) return b.sales - a.sales;
    const labelCmp = compareLabel(a.label, b.label);
    if (labelCmp !== 0) return labelCmp;
    return compareLabel(a.id, b.id);
  });

  return {
    totalSales: fromCents(totalCents),
    departments,
  };
}

export function formatNetSalesUnits(units: number, unitType: string | null): string {
  const u = num(units);
  const whole = Number.isInteger(u);
  const base = whole ? String(u) : trimMaxTwoDecimals(u);
  switch (unitType) {
    case 'KG':
      return `${base} kg`;
    case 'LBS':
      return `${base} lb`;
    case 'LITER':
      return `${base} L`;
    case 'ML':
      return `${base} mL`;
    default:
      return base;
  }
}

function trimMaxTwoDecimals(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const asStr = rounded.toFixed(2);
  return asStr.replace(/\.?0+$/, '') || '0';
}

function readItemRow(value: unknown): NetSalesItemRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const productId = typeof row.productId === 'string' ? row.productId : '';
  const name = typeof row.name === 'string' ? row.name : '';
  const unitType =
    row.unitType == null ? null : typeof row.unitType === 'string' ? row.unitType : null;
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
  const itemsRaw = row.items;
  if (!Array.isArray(itemsRaw)) return null;
  const items = itemsRaw
    .map((entry) => readItemRow(entry))
    .filter((item): item is NetSalesItemRow => item != null);
  return { id, label, sales, items };
}

export function readNetSalesBreakdown(value: unknown): NetSalesBreakdown | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const totalSales = Number(row.totalSales);
  if (!Number.isFinite(totalSales)) return null;
  if (!Array.isArray(row.departments)) return null;
  const departments = row.departments
    .map((entry) => readDepartmentRow(entry))
    .filter((dept): dept is NetSalesDepartmentRow => dept != null);
  return { totalSales, departments };
}