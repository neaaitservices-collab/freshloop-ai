import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { signedReceiveCaseCostChangePct } from '@/lib/domains/receiving/receivePriceJumpAlert';
import { unitCostVariancePct } from '@/lib/domains/receiving/receiveUnitMath';
import { normalizeSupplierCode } from '@/lib/domains/receiving/supplierProductMatch';
import { DEFAULT_PRICE_CHANGE_THRESHOLD_PCT } from '@/lib/domains/suppliers/priceChangeThreshold';
import { getOperationalStoreForRequest } from '@/lib/domains/stores/operationalStoreScope';

/** kg → lb factor used when a weighed pack or line is quoted in kilograms. */
export const KG_TO_LB = 2.20462;

export type UnusualPriceBasis = 'case' | 'per lb';
export type UnusualPriceSource = 'product' | 'price_list' | 'last_invoice';

export type UnusualPriceProduct = {
  receiveCaseCost: number | null;
  receivePackSize: number | null;
  packMeasureUnit: string | null;
  unitType?: string | null;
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
type InvoiceUnitKind = 'weighed' | 'each' | 'case';

const EACH_UNITS = new Set([
  'ea',
  'each',
  'unit',
  'units',
  'pc',
  'pcs',
  'piece',
  'pieces',
  'ct',
  'count',
]);

const CASE_UNITS = new Set([
  'case',
  'cases',
  'cs',
  'bag',
  'bags',
  'bg',
  'box',
  'boxes',
  'bx',
  'carton',
  'cartons',
  'ctn',
]);

let unusualPriceTestFailure = false;

/** Test-only: force the unusual-price computation to fail. Production routes never call this. */
export function setUnusualInvoicePriceTestFailure(fail: boolean) {
  if (process.env.NODE_ENV === 'production') return;
  unusualPriceTestFailure = fail;
}

function canonicalWeighedUnit(unit: string | null | undefined): WeighedKind | null {
  const raw = (unit ?? '').trim().toLowerCase().replace(/\.+$/g, '');
  if (raw === 'lb' || raw === 'lbs') return 'lb';
  if (raw === 'kg') return 'kg';
  return null;
}

function packMeasureForProduct(product: UnusualPriceProduct | null | undefined): string | null {
  const measured = product?.packMeasureUnit?.trim() ?? '';
  if (measured) return measured;
  const unitType = (product?.unitType ?? '').trim().toUpperCase();
  if (unitType === 'LBS') return 'lb';
  if (unitType === 'KG') return 'kg';
  return null;
}

/** True for invoice units LB, LBS, or KG, ignoring case. */
export function isWeighedUnit(unit: string | null | undefined): boolean {
  return canonicalWeighedUnit(unit) !== null;
}

function invoiceUnitKind(unit: string | null | undefined): InvoiceUnitKind {
  if (isWeighedUnit(unit)) return 'weighed';
  const raw = unit?.trim().toLowerCase() ?? '';
  if (EACH_UNITS.has(raw)) return 'each';
  if (!raw || CASE_UNITS.has(raw)) return 'case';
  return 'case';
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

function packCount(packSize: number | null | undefined): number | null {
  if (typeof packSize !== 'number' || !Number.isFinite(packSize) || !(packSize > 0)) return null;
  return packSize;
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
  kind: InvoiceUnitKind
): number | null {
  if (!quoted || !Number.isFinite(quoted.unitCost) || !(quoted.unitCost > 0)) return null;
  const quotedKind = invoiceUnitKind(quoted.unit);
  if (kind === 'weighed') {
    const perLb = costPerLb(quoted.unitCost, quoted.unit);
    return perLb == null ? null : roundCost(perLb);
  }
  if (quotedKind === 'weighed') return null;
  if (kind === 'each' && quotedKind === 'case') return null;
  if (kind === 'case' && quotedKind === 'each') return null;
  return quoted.unitCost;
}

function productUsualCost(
  line: UnusualPriceLineInput,
  kind: InvoiceUnitKind
): { usual: number; basis: UnusualPriceBasis } | null {
  if (line.createNew === true) return null;
  const product = line.product;
  if (!product) return null;
  const caseCost = product.receiveCaseCost;
  if (typeof caseCost !== 'number' || !Number.isFinite(caseCost) || !(caseCost > 0)) return null;
  if (kind === 'weighed') {
    const pounds = packWeightLb(product.receivePackSize, packMeasureForProduct(product));
    if (pounds == null) return null;
    return { usual: roundCost(caseCost / pounds), basis: 'per lb' };
  }
  if (kind === 'each') {
    const count = packCount(product.receivePackSize);
    if (count == null) return null;
    return { usual: roundCost(caseCost / count), basis: 'case' };
  }
  return { usual: caseCost, basis: 'case' };
}

/**
 * First matching usual cost for a review line: catalog receive cost, then the
 * supplier price-list row for the same code, then the last posted delivery.
 * Standard cost is never used. Weighed lines compare on a per-lb basis.
 * Each/unit lines compare against case cost ÷ pack size.
 */
export function usualCost(line: UnusualPriceLineInput): UsualCostPick | null {
  const comparable = invoiceComparableCost(line);
  if (!comparable) return null;
  const kind = invoiceUnitKind(line.invoiceUnit);

  const fromProduct = productUsualCost(line, kind);
  if (fromProduct) {
    return {
      usual: fromProduct.usual,
      invoice: comparable.invoice,
      basis: fromProduct.basis,
      source: 'product',
    };
  }

  const fromList = quotedComparableCost(line.priceListLine, kind);
  if (fromList != null) {
    return {
      usual: fromList,
      invoice: comparable.invoice,
      basis: comparable.basis,
      source: 'price_list',
    };
  }

  const fromInvoice = quotedComparableCost(line.lastInvoiceLine, kind);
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

function unusualPriceMeetsThreshold(invoice: number, usual: number, thresholdPct: number): boolean {
  const variance = unitCostVariancePct(invoice, usual);
  if (variance === null) return false;
  return variance >= thresholdPct;
}

/** Flag a line when its comparable invoice cost meets or exceeds the store threshold. */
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
  if (!unusualPriceMeetsThreshold(pick.invoice, pick.usual, threshold)) return null;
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
    select: {
      id: true,
      receiveCaseCost: true,
      receivePackSize: true,
      packMeasureUnit: true,
      unitType: true,
    },
  });
  return new Map(
    rows.map((row) => [
      row.id,
      {
        receiveCaseCost: row.receiveCaseCost,
        receivePackSize: row.receivePackSize,
        packMeasureUnit: row.packMeasureUnit,
        unitType: row.unitType,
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

type LastDeliveryCost = {
  productId: string;
  caseCost: number;
  packSize: number;
  packUnitAbbrev: string | null;
  originalUnitAbbrev: string | null;
};

type LastDeliveryRow = {
  catalogProductId: string | null;
  productId: string | null;
  caseCost: number;
  packSize: number;
  packUnitAbbrev: string | null;
  originalUnitAbbrev: string | null;
  storeId: string | null;
};

async function loadLastDeliveries(supplierId: string, productIds: string[]): Promise<LastDeliveryCost[]> {
  if (productIds.length === 0) return [];
  const scope = await getOperationalStoreForRequest();
  const storeFilter = scope.storeId
    ? Prisma.sql`AND (d.store_id = ${scope.storeId} OR d.store_id IS NULL)`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<LastDeliveryRow[]>`
    SELECT
      d.catalog_product_id AS "catalogProductId",
      d.product_id AS "productId",
      d.case_cost AS "caseCost",
      d.pack_size AS "packSize",
      d.pack_unit_abbrev AS "packUnitAbbrev",
      d.original_unit_abbrev AS "originalUnitAbbrev",
      d.store_id AS "storeId"
    FROM receiving_deliveries d
    INNER JOIN supplier_invoice_lines l ON l.id = d.id
    INNER JOIN supplier_invoice_documents doc ON doc.id = l.document_id
    WHERE doc.supplier_id = ${supplierId}
      AND (
        d.catalog_product_id IN (${Prisma.join(productIds)})
        OR d.product_id IN (${Prisma.join(productIds)})
      )
      ${storeFilter}
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT 200
  `;
  const out: LastDeliveryCost[] = [];
  for (const row of rows) {
    if (scope.storeId && row.storeId && row.storeId !== scope.storeId) continue;
    const productId = row.catalogProductId?.trim() || row.productId?.trim() || '';
    if (!productId) continue;
    out.push({
      productId,
      caseCost: row.caseCost,
      packSize: row.packSize,
      packUnitAbbrev: row.packUnitAbbrev,
      originalUnitAbbrev: row.originalUnitAbbrev,
    });
  }
  return out;
}

function deliveryBasisUnit(delivery: LastDeliveryCost): string | null {
  const original = delivery.originalUnitAbbrev?.trim() ?? '';
  if (original) return original;
  const pack = delivery.packUnitAbbrev?.trim() ?? '';
  return pack || null;
}

function quotedFromDelivery(
  delivery: LastDeliveryCost,
  invoiceUnit: string | null | undefined,
  product: UnusualPriceProduct | null
): UnusualPriceQuotedCost | null {
  if (!Number.isFinite(delivery.caseCost) || !(delivery.caseCost > 0)) return null;
  const basisUnit = deliveryBasisUnit(delivery);
  if (!basisUnit) return null;
  const invoiceKind = invoiceUnitKind(invoiceUnit);
  const deliveryKind = invoiceUnitKind(basisUnit);

  if (invoiceKind === 'weighed') {
    if (deliveryKind === 'weighed') {
      const perLb = costPerLb(delivery.caseCost, basisUnit);
      return perLb == null ? null : { unitCost: roundCost(perLb), unit: 'lb' };
    }
    if (deliveryKind !== 'case') return null;
    const pounds =
      packWeightLb(delivery.packSize, delivery.packUnitAbbrev) ??
      packWeightLb(product?.receivePackSize, packMeasureForProduct(product));
    if (pounds == null) return null;
    return { unitCost: roundCost(delivery.caseCost / pounds), unit: 'lb' };
  }

  if (deliveryKind === 'weighed') return null;

  if (invoiceKind === 'each') {
    if (deliveryKind === 'each') {
      return { unitCost: delivery.caseCost, unit: basisUnit };
    }
    const count = packCount(delivery.packSize) ?? packCount(product?.receivePackSize);
    if (count == null) return null;
    return { unitCost: roundCost(delivery.caseCost / count), unit: invoiceUnit?.trim() || 'units' };
  }

  if (deliveryKind !== 'case') return null;
  return { unitCost: delivery.caseCost, unit: 'case' };
}

function lastDeliveryLineFor(
  history: readonly LastDeliveryCost[],
  input: {
    productId: string | null;
    invoiceUnit: string | null | undefined;
    product: UnusualPriceProduct | null;
  }
): UnusualPriceQuotedCost | null {
  if (!input.productId) return null;
  for (const row of history) {
    if (row.productId !== input.productId) continue;
    const quoted = quotedFromDelivery(row, input.invoiceUnit, input.product);
    if (!quoted) continue;
    return quoted;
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
  if (unusualPriceTestFailure) {
    throw new Error('Unusual price check failed.');
  }
  const productIds = [
    ...new Set(input.lines.map((line) => line.productId?.trim()).filter((id): id is string => Boolean(id))),
  ];
  const codeProducts = await loadCodeProductIds(input.supplierId);
  for (const line of input.lines) {
    const codeKey =
      normalizeSupplierCode(line.supplierCode) ?? line.supplierCode?.trim().toUpperCase() ?? '';
    const matched = codeKey ? codeProducts.get(codeKey) : undefined;
    if (matched && !productIds.includes(matched)) productIds.push(matched);
  }
  const [products, lastDeliveries] = await Promise.all([
    loadProductsById(productIds),
    loadLastDeliveries(input.supplierId, productIds),
  ]);

  const unusualPrices: InvoiceUnusualPriceRow[] = [];
  input.lines.forEach((line, lineIndex) => {
    const productId = line.createNew === true ? '' : (line.productId?.trim() ?? '');
    const codeKey =
      normalizeSupplierCode(line.supplierCode) ?? line.supplierCode?.trim().toUpperCase() ?? '';
    const matchedProductId = productId || (codeKey ? (codeProducts.get(codeKey) ?? '') : '');
    const product = matchedProductId ? (products.get(matchedProductId) ?? null) : null;
    const flagged = isUnusualInvoicePrice(
      {
        invoiceUnitCost: line.invoiceUnitCost,
        invoiceUnit: line.invoiceUnit,
        productId: productId || null,
        supplierCode: line.supplierCode,
        createNew: line.createNew,
        product: productId ? product : null,
        priceListLine: priceListLineForCode(input.listLines, line.supplierCode),
        lastInvoiceLine: lastDeliveryLineFor(lastDeliveries, {
          productId: matchedProductId || null,
          invoiceUnit: line.invoiceUnit,
          product,
        }),
      },
      input.thresholdPct
    );
    if (!flagged) return;
    unusualPrices.push({ lineIndex, ...flagged });
  });
  return unusualPrices;
}
