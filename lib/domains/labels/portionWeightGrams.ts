import { conversionFactor } from '@/lib/domains/receiving/units';

/** Used only when the store unit catalog has no lb → g factor. 1 lb = 453.592 g. */
const LB_TO_GRAMS_FALLBACK = 453.592;
/** Used only when the store unit catalog has no oz → g factor. 1 oz = 28.3495 g. */
const OZ_TO_GRAMS_FALLBACK = 28.3495;

type PortionUnitFactorLookup = (from: string, to: string) => number | null;

function gramsPerCatalogUnit(unit: 'lb' | 'oz', lookup: PortionUnitFactorLookup): number {
  const factor = lookup(unit, 'g');
  if (factor != null && Number.isFinite(factor) && factor > 0) return factor;
  return unit === 'lb' ? LB_TO_GRAMS_FALLBACK : OZ_TO_GRAMS_FALLBACK;
}

function scaledGrams(quantity: number, gramsEach: number): number | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  const grams = quantity * gramsEach;
  return Number.isFinite(grams) && grams > 0 ? grams : null;
}

/** Pull the first weight in grams from portion size or yield copy (e.g. "12 oz cup", "~310 g each", "1 lb loaf"). */
export function parsePortionWeightGrams(
  text: string | null | undefined,
  lookup: PortionUnitFactorLookup = conversionFactor
): number | null {
  if (!text?.trim()) return null;
  const normalized = text.replace(/,/g, '').toLowerCase();

  const gramMatch = normalized.match(/(?:~|approx\.?\s*)?(\d+(?:\.\d+)?)\s*(?:g|gram|grams)\b/);
  if (gramMatch) {
    const grams = Number(gramMatch[1]);
    return Number.isFinite(grams) && grams > 0 ? grams : null;
  }

  const kgMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilogram|kilograms)\b/);
  if (kgMatch) {
    const kg = Number(kgMatch[1]);
    if (!Number.isFinite(kg) || kg <= 0) return null;
    return kg * 1000;
  }

  const lbMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:pounds|pound|lbs|lb)\b/);
  if (lbMatch) {
    return scaledGrams(Number(lbMatch[1]), gramsPerCatalogUnit('lb', lookup));
  }

  const ozMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:ounces|ounce|oz)\b/);
  if (ozMatch) {
    return scaledGrams(Number(ozMatch[1]), gramsPerCatalogUnit('oz', lookup));
  }

  return null;
}
