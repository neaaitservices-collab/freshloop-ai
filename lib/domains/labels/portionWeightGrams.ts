const OZ_TO_GRAMS = 28.3495;

/** Pull the first weight in grams from portion size or yield copy (e.g. "12 oz cup", "~310 g each"). */
export function parsePortionWeightGrams(text: string | null | undefined): number | null {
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

  const ozMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:oz|ounce|ounces)\b/);
  if (ozMatch) {
    const oz = Number(ozMatch[1]);
    if (!Number.isFinite(oz) || oz <= 0) return null;
    return oz * OZ_TO_GRAMS;
  }

  return null;
}