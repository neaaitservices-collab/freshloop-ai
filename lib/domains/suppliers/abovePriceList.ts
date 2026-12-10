import { Prisma } from '@prisma/client';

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
};

function lineCostMap(lines: ListLine[]): {
  byProduct: Map<string, number>;
  bySku: Map<string, number>;
  byName: Map<string, number>;
} {
  const byProduct = new Map<string, number>();
  const bySku = new Map<string, number>();
  const byName = new Map<string, number>();
  for (const line of lines) {
    if (line.productId) byProduct.set(line.productId, line.unitCost);
    const sku = line.supplierSku?.trim().toUpperCase();
    if (sku) bySku.set(sku, line.unitCost);
    const name = line.rawName.trim().toLowerCase();
    if (name) byName.set(name, line.unitCost);
  }
  return { byProduct, bySku, byName };
}

export function resolveListUnitCost(
  input: AbovePriceListLineInput,
  lines: ListLine[],
  productNameById: Map<string, string>
): { listUnitCost: number; productId: string; productName: string } | null {
  const maps = lineCostMap(lines);
  const productId = input.productId?.trim();
  if (productId && maps.byProduct.has(productId)) {
    return {
      listUnitCost: maps.byProduct.get(productId)!,
      productId,
      productName: productNameById.get(productId) ?? productId,
    };
  }
  const sku = input.supplierCode?.trim().toUpperCase();
  if (sku && maps.bySku.has(sku)) {
    const listUnitCost = maps.bySku.get(sku)!;
    const name = input.lineName?.trim() || sku;
    if (productId) {
      return { listUnitCost, productId, productName: productNameById.get(productId) ?? name };
    }
    return null;
  }
  const nameKey = input.lineName?.trim().toLowerCase();
  if (nameKey && maps.byName.has(nameKey) && productId) {
    return {
      listUnitCost: maps.byName.get(nameKey)!,
      productId,
      productName: productNameById.get(productId) ?? input.lineName!.trim(),
    };
  }
  if (productId && maps.byProduct.has(productId)) {
    return {
      listUnitCost: maps.byProduct.get(productId)!,
      productId,
      productName: productNameById.get(productId) ?? productId,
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
    if (!isAboveActiveListCost(line.invoiceUnitCost, resolved.listUnitCost)) continue;
    const overcharge = aboveListOvercharge({
      quantity: line.quantity,
      invoiceUnitCost: line.invoiceUnitCost,
      listUnitCost: resolved.listUnitCost,
    });
    if (overcharge <= 0) continue;
    out.push({
      productId: resolved.productId,
      productName: resolved.productName,
      listUnitCost: resolved.listUnitCost,
      invoiceUnitCost: line.invoiceUnitCost,
      quantity: line.quantity,
      overcharge,
    });
  }
  return out;
}

export async function loadActivePriceListLines(
  db: Prisma.TransactionClient | typeof import('@/lib/db/prisma').prisma,
  supplierId: string
): Promise<ListLine[]> {
  try {
    const list = await db.supplierPriceList.findFirst({
      where: { supplierId, status: 'ACTIVE' },
      include: { lines: { select: { productId: true, supplierSku: true, rawName: true, unitCost: true } } },
      orderBy: { effectiveFrom: 'desc' },
    });
    return list?.lines ?? [];
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021') return [];
    throw error;
  }
}