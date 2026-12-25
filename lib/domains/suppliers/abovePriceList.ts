import type { Prisma } from '@prisma/client';
import { prismaErrorCode } from '@/lib/db/prismaErrorCode';
import {
  getOperationalStoreForRequest,
  type OperationalStoreScope,
} from '@/lib/domains/stores/operationalStoreScope';
import { convertUnitCostBetweenMeasures } from '@/lib/domains/inventory/countSessions/countUnitConversion';

export const ABOVE_PRICE_LIST_NOTE = 'Above price list';

/** Invoice unit cost is above list when it exceeds list cost by more than 0.5%. */
export function isAboveActiveListCost(invoiceUnitCost: number, listUnitCost: number): boolean {
  if (!Number.isFinite(invoiceUnitCost) || !Number.isFinite(listUnitCost) || listUnitCost <= 0) {
    return invoiceUnitCost > listUnitCost && listUnitCost >= 0;
  }
  const cap = listUnitCost * 1.005;
  return invoiceUnitCost - cap > 1e-6;
}

export function aboveListOvercharge(input: {
  quantity: number;
  invoiceUnitCost: number;
  listUnitCost: number;
}): number {
  const qty = Number.isFinite(input.quantity) ? input.quantity : 0;
  const diff = input.invoiceUnitCost - input.listUnitCost;
  if (qty <= 0 || diff <= 0) return 0;
  return Number((qty * diff).toFixed(2));
}

export type AbovePriceListLineInput = {
  productId?: string | null;
  supplierCode?: string | null;
  lineName?: string | null;
  quantity: number;
  invoiceUnitCost: number;
  invoiceUnit?: string | null;
};

export type AbovePriceListAlert = {
  productId: string;
  productName: string;
  listUnitCost: number;
  invoiceUnitCost: number;
  quantity: number;
  overcharge: number;
};

type ListLine = {
  productId: string | null;
  supplierSku: string | null;
  rawName: string;
  unitCost: number;
  unit: string;
};

type ListCostRow = {
  unitCost: number;
  unit: string;
};

function lineCostMap(lines: ListLine[]): {
  byProduct: Map<string, ListCostRow>;
  bySku: Map<string, ListCostRow>;
  byName: Map<string, ListCostRow>;
} {
  const byProduct = new Map<string, ListCostRow>();
  const bySku = new Map<string, ListCostRow>();
  const byName = new Map<string, ListCostRow>();
  const row = (line: ListLine): ListCostRow => ({ unitCost: line.unitCost, unit: line.unit });
  for (const line of lines) {
    if (line.productId) byProduct.set(line.productId, row(line));
    const sku = line.supplierSku?.trim().toUpperCase();
    if (sku) bySku.set(sku, row(line));
    const name = line.rawName.trim().toLowerCase();
    if (name) byName.set(name, row(line));
  }
  return { byProduct, bySku, byName };
}

function invoiceUnitCostInListUnit(
  invoiceUnitCost: number,
  invoiceUnit: string | undefined | null,
  listUnit: string
): number | null {
  const quotedUnit = invoiceUnit?.trim() || listUnit;
  return convertUnitCostBetweenMeasures(invoiceUnitCost, quotedUnit, listUnit);
}

export function resolveListUnitCost(
  input: AbovePriceListLineInput,
  lines: ListLine[],
  productNameById: Map<string, string>
): { listUnitCost: number; productId: string; productName: string; listUnit: string } | null {
  const maps = lineCostMap(lines);
  const productId = input.productId?.trim();
  const pick = (row: ListCostRow) => {
    const invoiceComparable = invoiceUnitCostInListUnit(
      input.invoiceUnitCost,
      input.invoiceUnit,
      row.unit
    );
    if (invoiceComparable == null) return null;
    return {
      listUnitCost: row.unitCost,
      listUnit: row.unit,
      invoiceUnitCost: invoiceComparable,
    };
  };

  if (productId && maps.byProduct.has(productId)) {
    const compared = pick(maps.byProduct.get(productId)!);
    if (!compared) return null;
    return {
      listUnitCost: compared.listUnitCost,
      productId,
      productName: productNameById.get(productId) ?? productId,
      listUnit: compared.listUnit,
    };
  }
  const sku = input.supplierCode?.trim().toUpperCase();
  if (sku && maps.bySku.has(sku)) {
    const compared = pick(maps.bySku.get(sku)!);
    if (!compared) return null;
    const name = input.lineName?.trim() || sku;
    if (productId) {
      return {
        listUnitCost: compared.listUnitCost,
        productId,
        productName: productNameById.get(productId) ?? name,
        listUnit: compared.listUnit,
      };
    }
    return null;
  }
  const nameKey = input.lineName?.trim().toLowerCase();
  if (nameKey && maps.byName.has(nameKey) && productId) {
    const compared = pick(maps.byName.get(nameKey)!);
    if (!compared) return null;
    return {
      listUnitCost: compared.listUnitCost,
      productId,
      productName: productNameById.get(productId) ?? input.lineName!.trim(),
      listUnit: compared.listUnit,
    };
  }
  return null;
}

export function computeAbovePriceListAlerts(input: {
  lines: AbovePriceListLineInput[];
  listLines: ListLine[];
  productNames: Map<string, string>;
}): AbovePriceListAlert[] {
  const out: AbovePriceListAlert[] = [];
  for (const line of input.lines) {
    const resolved = resolveListUnitCost(line, input.listLines, input.productNames);
    if (!resolved) continue;
    const invoiceComparable = invoiceUnitCostInListUnit(
      line.invoiceUnitCost,
      line.invoiceUnit,
      resolved.listUnit
    );
    if (invoiceComparable == null) continue;
    if (!isAboveActiveListCost(invoiceComparable, resolved.listUnitCost)) continue;
    const overcharge = aboveListOvercharge({
      quantity: line.quantity,
      invoiceUnitCost: invoiceComparable,
      listUnitCost: resolved.listUnitCost,
    });
    if (overcharge <= 0) continue;
    out.push({
      productId: resolved.productId,
      productName: resolved.productName,
      listUnitCost: resolved.listUnitCost,
      invoiceUnitCost: invoiceComparable,
      quantity: line.quantity,
      overcharge,
    });
  }
  return out;
}

export async function loadActivePriceListLines(
  db: Prisma.TransactionClient | typeof import('@/lib/db/prisma').prisma,
  supplierId: string,
  storeScope?: OperationalStoreScope
): Promise<ListLine[]> {
  try {
    const scope = storeScope ?? (await getOperationalStoreForRequest());
    const storeIdFilter = scope.multiStore ? { storeId: scope.storeId } : {};
    const list = await db.supplierPriceList.findFirst({
      where: { supplierId, status: 'ACTIVE', ...storeIdFilter },
      include: {
        lines: {
          select: { productId: true, supplierSku: true, rawName: true, unitCost: true, unit: true },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });
    return list?.lines ?? [];
  } catch (error) {
    if (prismaErrorCode(error) === 'P2021') return [];
    throw error;
  }
}