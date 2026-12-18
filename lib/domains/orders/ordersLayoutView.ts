/**
 * Pure view model for the Orders phone layout.
 * Rows stay in the order the caller passes; this file does not fetch or sort suppliers.
 */

export type OrdersLayoutRow = {
  id: string;
  name: string;
  supplier: string;
  belowPar: boolean;
  lineCost: number;
};

export type OrdersSupplierGroup = {
  supplier: string;
  rows: OrdersLayoutRow[];
  itemCount: number;
  total: number;
};

export type OrdersSummary = {
  belowPar: number;
  total: number;
  suppliers: number;
};

export type OrdersSupplierChip = {
  id: string;
  supplier: string | null;
  count: number;
};

export const ORDER_CARD_PREVIEW_COUNT = 3;

export function moneyTotal(values: readonly number[]): number {
  const cents = values.reduce((sum, value) => sum + Math.round(value * 100), 0);
  return cents / 100;
}

export function groupRowsBySupplier(rows: readonly OrdersLayoutRow[]): OrdersSupplierGroup[] {
  const order: string[] = [];
  const bySupplier = new Map<string, OrdersLayoutRow[]>();
  for (const row of rows) {
    const existing = bySupplier.get(row.supplier);
    if (!existing) {
      order.push(row.supplier);
      bySupplier.set(row.supplier, [row]);
    } else {
      existing.push(row);
    }
  }
  return order.map((supplier) => {
    const groupRows = bySupplier.get(supplier) ?? [];
    return {
      supplier,
      rows: groupRows,
      itemCount: groupRows.length,
      total: moneyTotal(groupRows.map((row) => row.lineCost)),
    };
  });
}

export function summaryStrip(rows: readonly OrdersLayoutRow[]): OrdersSummary {
  return {
    belowPar: rows.filter((row) => row.belowPar).length,
    total: moneyTotal(rows.map((row) => row.lineCost)),
    suppliers: groupRowsBySupplier(rows).length,
  };
}

export function supplierChips(groups: readonly OrdersSupplierGroup[]): OrdersSupplierChip[] {
  return [
    { id: 'all', supplier: null, count: groups.length },
    ...groups.map((group) => ({
      id: group.supplier,
      supplier: group.supplier,
      count: group.itemCount,
    })),
  ];
}

export function filterGroupsByChip(
  groups: readonly OrdersSupplierGroup[],
  chipId: string
): OrdersSupplierGroup[] {
  if (chipId === 'all') return [...groups];
  return groups.filter((group) => group.supplier === chipId);
}

export function filterGroupsBySearch(
  groups: readonly OrdersSupplierGroup[],
  query: string
): OrdersSupplierGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...groups];
  const next: OrdersSupplierGroup[] = [];
  for (const group of groups) {
    if (group.supplier.toLowerCase().includes(needle)) {
      next.push(group);
      continue;
    }
    const rows = group.rows.filter((row) => row.name.toLowerCase().includes(needle));
    if (rows.length === 0) continue;
    next.push({
      supplier: group.supplier,
      rows,
      itemCount: rows.length,
      total: moneyTotal(rows.map((row) => row.lineCost)),
    });
  }
  return next;
}

/** First visible supplier is open. A focused supplier wins when it is in the list. */
export function defaultOpenSupplier(
  groups: readonly OrdersSupplierGroup[],
  focusSupplier: string | null
): string | null {
  if (focusSupplier && groups.some((group) => group.supplier === focusSupplier)) {
    return focusSupplier;
  }
  return groups[0]?.supplier ?? null;
}

export function supplierRowPreview<T>(
  rows: readonly T[],
  expanded: boolean
): { visible: T[]; moreLabel: string | null } {
  if (expanded || rows.length <= ORDER_CARD_PREVIEW_COUNT) {
    return { visible: [...rows], moreLabel: null };
  }
  const more = rows.length - ORDER_CARD_PREVIEW_COUNT;
  return {
    visible: rows.slice(0, ORDER_CARD_PREVIEW_COUNT),
    moreLabel: `Show ${more} more items`,
  };
}
