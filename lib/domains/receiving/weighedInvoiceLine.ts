/** Invoice lines sold by weight, and the guards that keep them off bag/case SKUs. */

const WEIGHED_LINE_UNITS = new Set(['lb', 'lbs', 'kg']);
const WEIGHT_PACK_UNITS = new Set(['lb', 'lbs', 'kg']);

export interface ProductPackFacts {
  packMeasureUnit?: string | null;
  unitType?: string | null;
  receivePackSize?: number | null;
  receiveCaseCost?: number | null;
}

export interface SameCommitReuseFacts {
  reusedProductCreatedEarlierInThisCommit: boolean;
  currentSupplierCode?: string | null;
  priorSupplierCode?: string | null;
  currentUnit?: string | null;
  priorUnit?: string | null;
}

function normalizedUnit(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\.+$/g, '');
}

function normalizedSupplierCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

/** Printed line unit is LB, LBS, or KG. */
export function isWeighedInvoiceLine(unit: string | null | undefined): boolean {
  return WEIGHED_LINE_UNITS.has(normalizedUnit(unit));
}

function packUnitKey(product: ProductPackFacts): string {
  const measured = normalizedUnit(product.packMeasureUnit);
  if (measured) return measured;
  const unitType = (product.unitType ?? '').trim().toUpperCase();
  if (unitType === 'LBS') return 'lb';
  if (unitType === 'KG') return 'kg';
  return '';
}

function packUnitIsWeight(product: ProductPackFacts): boolean {
  return WEIGHT_PACK_UNITS.has(packUnitKey(product));
}

/**
 * Bag/case pack: pack unit is not lb/kg, or receive pack is greater than 1
 * with a non-weight unit.
 */
export function productHasNonWeightPack(product: ProductPackFacts): boolean {
  const weightUnit = packUnitIsWeight(product);
  if (!weightUnit) return true;
  const receivePackSize = product.receivePackSize ?? 0;
  return receivePackSize > 1 && !weightUnit;
}

/** True when the posted line is weighed, using invoice unit first. */
export function isWeighedPostedLine(input: {
  invoiceUnit?: string | null;
  originalUnitAbbrev?: string | null;
  retailUnit?: string | null;
}): boolean {
  return isWeighedInvoiceLine(weighedLineUnitFromPost(input));
}

/**
 * Skip reusing a product created earlier on this same invoice when the
 * supplier codes differ, or one line is weighed and the other is not.
 * Pre-existing catalog products keep today's reuse.
 */
export function shouldSkipSameCommitProductReuse(input: SameCommitReuseFacts): boolean {
  if (!input.reusedProductCreatedEarlierInThisCommit) return false;
  const currentCode = normalizedSupplierCode(input.currentSupplierCode);
  const priorCode = normalizedSupplierCode(input.priorSupplierCode);
  if (currentCode && priorCode && currentCode !== priorCode) return true;
  return isWeighedInvoiceLine(input.currentUnit) !== isWeighedInvoiceLine(input.priorUnit);
}

/** A weighed receipt must not rewrite an existing bag/case cost or pack. */
export function shouldPreserveCasePackOnWeighedReceipt(
  lineUnit: string | null | undefined,
  product: ProductPackFacts
): boolean {
  if (!isWeighedInvoiceLine(lineUnit)) return false;
  if (!productHasNonWeightPack(product)) return false;
  return (product.receiveCaseCost ?? 0) > 0;
}

/** Do not learn a weighed supplier code onto a bag/case item. */
export function shouldSkipWeighedSupplierCodeLearn(
  lineUnit: string | null | undefined,
  product: ProductPackFacts
): boolean {
  return isWeighedInvoiceLine(lineUnit) && productHasNonWeightPack(product);
}

export function weighedLineUnitFromPost(input: {
  invoiceUnit?: string | null;
  originalUnitAbbrev?: string | null;
  retailUnit?: string | null;
}): string {
  const invoiceUnit = (input.invoiceUnit ?? '').trim();
  if (invoiceUnit) return invoiceUnit;
  const original = (input.originalUnitAbbrev ?? '').trim();
  if (original) return original;
  return (input.retailUnit ?? '').trim();
}
