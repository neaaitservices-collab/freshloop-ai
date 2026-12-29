import { prisma } from '@/lib/db/prisma';
import { signedReceiveCaseCostChangePct } from '@/lib/domains/receiving/receivePriceJumpAlert';
import { unitCostExceedsPriceChangeThreshold } from '@/lib/domains/receiving/receiveUnitMath';
import { normalizeSupplierCode } from '@/lib/domains/receiving/supplierProductMatch';
import { DEFAULT_PRICE_CHANGE_THRESHOLD_PCT } from '@/lib/domains/suppliers/priceChangeThreshold';

/** kg → lb factor used when a weighed pack or line is quoted in kilograms. */
export const KG_TO_LB = 2.20462;

export type UnusualPriceBasis = 'case' | 'per lb';
export type UnusualPriceSource = 'product' | 'price_list' | 'last_invoice';

export type UnusualPriceProduct = {
  receiveCaseCost: number | null;
  receivePackSize: number | null;
  packMeasureUnit: string | null;
};

export type UnusualPriceQuotedCost = {
  unitCost: number;
  unit: string;
};

export type UnusualPriceLineInput = {
  invoiceUnitCost: number;
  invoiceUnit?: string | null;
  productId?: string | null;
  supplierCode?: string | null;
  createNew?: boolean;
  product?: UnusualPriceProduct | null;
  priceListLine?: UnusualPriceQuotedCost | null;
  lastInvoiceLine?: UnusualPriceQuotedCost | null;
};

export type UsualCostPick = {
  usual: number;
  invoice: number;
  basis: UnusualPriceBasis;
  source: UnusualPriceSource;
};

export type UnusualInvoicePrice = UsualCostPick & {
  pctChange: number;
};

export type InvoiceUnusualPriceRow = UnusualInvoicePrice & {
  lineIndex: number;
};

export type CheckInvoiceUnusualLine = {
  productId?: string;
  supplierCode?: string;
  invoiceUnitCost: number;
  invoiceUnit?: string;
  createNew?: boolean;
};

export type UnusualPriceListLine = {
  supplierSku: string | null;
  unitCost: number;
  unit: string;
};

type WeighedKind = 'lb' | 'kg';

function canonicalWeighedUnit(unit: string | null | undefined): WeighedKind | null {
  const raw = unit?.trim().toLowerCase() ?? '';
  if (raw === 'lb' || raw === 'lbs') return 'lb';
  if (raw === 'kg') return 'kg';
  return null;
}

/** True for invoice units LB, LBS, or KG, ignoring case. */
export function isWeighedUnit(unit: string | null | undefined): boolean {
  return canonicalWeighedUnit(unit) !== null;
}

function roundCost(value: number): number {
  return Number(value.toFixed(4));
}

function costPerLb(unitCost: number, unit: string | null | undefined): number | null {
  const kind = canonicalWeighedUnit(unit);
  if (kind === 'lb') return unitCost;
  if (kind === 'kg') return unitCost / KG_TO_LB;
  return null;
}

function packWeightLb(packSize: number | null | undefined, packMeasureUnit: string | null | undefined): number | null {
  if (typeof packSize !== 'number' || !Number.isFinite(packSize) || !(packSize > 0)) return null;
  const kind = canonicalWeighedUnit(packMeasureUnit);
  if (kind === 'lb') return packSize;
  if (kind === 'kg') return packSize * KG_TO_LB;
  return null;
}

function invoiceComparableCost(line: UnusualPriceLineInput): { invoice: number; basis: UnusualPriceBasis } | null {
  if (!Number.isFinite(line.invoiceUnitCost) || line.invoiceUnitCost < 0) return null;
  if (isWeighedUnit(line.invoiceUnit)) {
    const perLb = costPerLb(line.invoiceUnitCost, line.invoiceUnit);
    if (perLb == null) return null;
    return { invoice: roundCost(perLb), basis: 'per lb' };
  }
  return { invoice: line.invoiceUnitCost, basis: 'case' };
}

function quotedComparableCost(
  quoted: UnusualPriceQuotedCost | null | undefined,
  weighed: boolean
): number | null {
  if (!quoted || !Number.isFinite(quoted.unitCost) || !(quoted.unitCost > 0)) return null;
  if (weighed) {
    const perLb = costPerLb(quoted.unitCost, quoted.unit);
    return perLb == null ? null : roundCost(perLb);
  }
  if (isWeighedUnit(quoted.unit)) return null;
  return quoted.unitCost;
}

function productUsualCost(
  line: UnusualPriceLineInput,
  weighed: boolean
): { usual: number; basis: UnusualPriceBasis } | null {
  if (line.createNew === true) return null;
  const product = line.product;
  if (!product) return null;
  const caseCost = product.receiveCaseCost;
  if (typeof caseCost !== 'number' || !Number.isFinite(caseCost) || !(caseCost > 0)) return null;
  if (!weighed) return { usual: caseCost, basis: 'case' };
  const pounds = packWeightLb(product.receivePackSize, product.packMeasureUnit);
  if (pounds == null) return null;
  return { usual: roundCost(caseCost / pounds), basis: 'per lb' };
}

/**
 * First matching usual cost for a review line: catalog receive cost, then the
 * supplier price-list row for the same code, then the last posted invoice line.
 * Standard cost is never used. Weighed lines compare on a per-lb basis.
 */
export function usualCost(line: UnusualPriceLineInput): UsualCostPick | null {
  const comparable = invoiceComparableCost(line);
  if (!comparable) return null;
  const weighed = comparable.basis === 'per lb';

  const fromProduct = productUsualCost(line, weighed);
  if (fromProduct) {
    return {
      usual: fromProduct.usual,
      invoice: comparable.invoice,
      basis: fromProduct.basis,
      source: 'product',
    };
  }

  const fromList = quotedComparableCost(line.priceListLine, weighed);
  if (fromList != null) {
    return {
      usual: fromList,
      invoice: comparable.invoice,
      basis: comparable.basis,
      source: 'price_list',
    };
  }

  const fromInvoice = quotedComparableCost(line.lastInvoiceLine, weighed);
  if (fromInvoice != null) {
    return {
      usual: fromInvoice,
      invoice: comparable.invoice,
      basis: comparable.basis,
      source: 'last_invoice',
    };
  }

  return null;
}

/** Flag a line when its comparable invoice cost moves past the store threshold. */
export function isUnusualInvoicePrice(
  line: UnusualPriceLineInput,
  thresholdPct: number = DEFAULT_PRICE_CHANGE_THRESHOLD_PCT
): UnusualInvoicePrice | null {
  const pick = usualCost(line);
  if (!pick) return null;
  const threshold =
    typeof thresholdPct === 'number' && Number.isFinite(thresholdPct)
      ? thresholdPct
      : DEFAULT_PRICE_CHANGE_THRESHOLD_PCT;
  if (
    !unitCostExceedsPriceChangeThreshold({
      newUnitCost: pick.invoice,
      benchmarkUnitCost: pick.usual,
      thresholdPct: threshold,
    })
  ) {
    return null;
  }
  const pctChange = signedReceiveCaseCostChangePct(pick.invoice, pick.usual);
  if (pctChange === null) return null;
  return { ...pick, pctChange };
}

function codesMatch(left: string | null | undefined, right: string | null | undefined): boolean {
  const a = normalizeSupplierCode(left) ?? left?.trim().toUpperCase() ?? '';
  const b = normalizeSupplierCode(right) ?? right?.trim().toUpperCase() ?? '';
  return Boolean(a) && a === b;
}

function priceListLineForCode(
  listLines: readonly UnusualPriceListLine[],
  supplierCode: string | null | undefined
): UnusualPriceQuotedCost | null {
  if (!supplierCode?.trim()) return null;
  for (const row of listLines) {
    if (!codesMatch(row.supplierSku, supplierCode)) continue;
    return { unitCost: row.unitCost, unit: row.unit };
  }
  return null;
}

async function loadProductsById(productIds: string[]): Promise<Map<string, UnusualPriceProduct>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, receiveCaseCost: true, receivePackSize: true, packMeasureUnit: true },
  });
  return new Map(
    rows.map((row) => [
      row.id,
      {
        receiveCaseCost: row.receiveCaseCost,
        receivePackSize: row.receivePackSize,
        packMeasureUnit: row.packMeasureUnit,
      },
    ])
  );
}

async function loadCodeProductIds(supplierId: string): Promise<Map<string, string>> {
  const rows = await prisma.supplierProductMatch.findMany({
    where: { supplierId, matchType: 'code' },
    select: { matchKey: true, productId: true },
  });
  const byCode = new Map<string, string>();
  for (const row of rows) {
    const key = normalizeSupplierCode(row.matchKey) ?? row.matchKey.trim().toUpperCase();
    if (key && !byCode.has(key)) byCode.set(key, row.productId);
  }
  return byCode;
}

type LastInvoiceCost = UnusualPriceQuotedCost & { productId: string | null; name: string };

async function loadLastInvoiceLines(supplierId: string): Promise<LastInvoiceCost[]> {
  const invoices = await prisma.vendorInvoice.findMany({
    where: { supplierId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 40,
    select: {
      invoiceLineItems: {
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          name: true,
          unit: true,
          unitCost: true,
          inventoryItem: { select: { productId: true } },
        },
      },
    },
  });
  const out: LastInvoiceCost[] = [];
  for (const invoice of invoices) {
    for (const line of invoice.invoiceLineItems) {
      out.push({
        unitCost: line.unitCost,
        unit: line.unit,
        productId: line.inventoryItem?.productId ?? null,
        name: line.name,
      });
    }
  }
  return out;
}

function lastInvoiceLineFor(
  history: readonly LastInvoiceCost[],
  input: { productId: string | null; weighed: boolean }
): UnusualPriceQuotedCost | null {
  if (!input.productId) return null;
  for (const row of history) {
    if (row.productId !== input.productId) continue;
    if (quotedComparableCost(row, input.weighed) == null) continue;
    return { unitCost: row.unitCost, unit: row.unit };
  }
  return null;
}

/**
 * Unusual-price flags for every check-invoice line, including create-new rows
 * that have a supplier code and no catalog product yet.
 */
export async function computeInvoiceUnusualPrices(input: {
  supplierId: string;
  lines: readonly CheckInvoiceUnusualLine[];
  listLines: readonly UnusualPriceListLine[];
  thresholdPct: number;
}): Promise<InvoiceUnusualPriceRow[]> {
  const productIds = [
    ...new Set(input.lines.map((line) => line.productId?.trim()).filter((id): id is string => Boolean(id))),
  ];
  const [products, codeProducts, lastInvoiceLines] = await Promise.all([
    loadProductsById(productIds),
    loadCodeProductIds(input.supplierId),
    loadLastInvoiceLines(input.supplierId),
  ]);

  const unusualPrices: InvoiceUnusualPriceRow[] = [];
  input.lines.forEach((line, lineIndex) => {
    const productId = line.createNew === true ? '' : (line.productId?.trim() ?? '');
    const codeKey =
      normalizeSupplierCode(line.supplierCode) ?? line.supplierCode?.trim().toUpperCase() ?? '';
    const matchedProductId = productId || (codeKey ? (codeProducts.get(codeKey) ?? '') : '');
    const weighed = isWeighedUnit(line.invoiceUnit);
    const flagged = isUnusualInvoicePrice(
      {
        invoiceUnitCost: line.invoiceUnitCost,
        invoiceUnit: line.invoiceUnit,
        productId: productId || null,
        supplierCode: line.supplierCode,
        createNew: line.createNew,
        product: productId ? (products.get(productId) ?? null) : null,
        priceListLine: priceListLineForCode(input.listLines, line.supplierCode),
        lastInvoiceLine: lastInvoiceLineFor(lastInvoiceLines, {
          productId: matchedProductId || null,
          weighed,
        }),
      },
      input.thresholdPct
    );
    if (!flagged) return;
    unusualPrices.push({ lineIndex, ...flagged });
  });
  return unusualPrices;
}
