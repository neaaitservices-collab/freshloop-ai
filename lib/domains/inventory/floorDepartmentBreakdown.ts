import { Department, InventoryLocation } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { canonicalDepartmentCode } from '@/lib/domains/inventory/inventoryCatalog';
import type { StockLevel } from '@/lib/domains/inventory/stock';
import type { OperationalStoreScope } from '@/lib/domains/stores/operationalStoreScope';
import { operationalStoreWhere } from '@/lib/domains/stores/operationalStorePredicate';

export type FloorDepartmentSlice = { department: string; qty: number };

function effectiveLotDepartment(
  lotDepartment: Department | null | undefined,
  catalogDepartment: string
): string {
  return canonicalDepartmentCode(lotDepartment ?? catalogDepartment);
}

/** Aggregate open Retail_Floor lots by department and reconcile to row.onHand. */
export async function attachFloorDepartmentBreakdowns(
  rows: StockLevel[],
  scope?: OperationalStoreScope
): Promise<StockLevel[]> {
  if (rows.length === 0) return rows;
  const productIds = [...new Set(rows.map((r) => r.productId))];
  const storeFilter = operationalStoreWhere(scope);
  const lots = await prisma.inventoryLot.findMany({
    where: {
      productId: { in: productIds },
      location: InventoryLocation.Retail_Floor,
      qtyRemaining: { gt: 0 },
      ...(storeFilter ?? {}),
    },
    select: {
      productId: true,
      qtyRemaining: true,
      department: true,
      product: { select: { department: true } },
    },
  });

  const buckets = new Map<string, Map<string, number>>();
  for (const lot of lots) {
    const dept = effectiveLotDepartment(lot.department, lot.product.department);
    const byDept = buckets.get(lot.productId) ?? new Map<string, number>();
    byDept.set(dept, Number(((byDept.get(dept) ?? 0) + lot.qtyRemaining).toFixed(4)));
    buckets.set(lot.productId, byDept);
  }

  return rows.map((row) => {
    const onHand = Number(row.onHand ?? 0);
    if (onHand <= 0) {
      return { ...row, floorDepartmentBreakdown: undefined, floorDepartmentKey: undefined };
    }
    const byDept = buckets.get(row.productId);
    if (!byDept || byDept.size === 0) {
      const key = canonicalDepartmentCode(row.department);
      return {
        ...row,
        floorDepartmentBreakdown: [{ department: key, qty: onHand }],
        floorDepartmentKey: undefined,
      };
    }
    let breakdown: FloorDepartmentSlice[] = Array.from(byDept.entries()).map(([department, qty]) => ({
      department,
      qty: Number(qty.toFixed(4)),
    }));
    const sum = breakdown.reduce((s, slice) => s + slice.qty, 0);
    const delta = Number((onHand - sum).toFixed(4));
    if (Math.abs(delta) > 0.0001) {
      const catalogKey = canonicalDepartmentCode(row.department);
      let target = breakdown.find((b) => b.department === catalogKey);
      if (!target) {
        target = { department: catalogKey, qty: 0 };
        breakdown = [...breakdown, target];
      }
      target.qty = Number((target.qty + delta).toFixed(4));
    }
    breakdown = breakdown.filter((b) => b.qty > 0.0001);
    if (breakdown.length <= 1) {
      const only = breakdown[0]?.department ?? canonicalDepartmentCode(row.department);
      return {
        ...row,
        floorDepartmentBreakdown: breakdown.length ? breakdown : [{ department: only, qty: onHand }],
        floorDepartmentKey: undefined,
      };
    }
    return { ...row, floorDepartmentBreakdown: breakdown, floorDepartmentKey: undefined };
  });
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
    if (!breakdown || breakdown.length <= 1) {
      out.push(row);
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