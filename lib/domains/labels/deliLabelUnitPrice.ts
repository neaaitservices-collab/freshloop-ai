import type { RecipeFusionResult } from '@/lib/types';
import { parsePortionWeightGrams } from '@/lib/domains/labels/portionWeightGrams';

export function resolvePortionWeightGrams(
  recipe: Pick<RecipeFusionResult, 'portionWeightGrams' | 'portionSize' | 'estimatedYield'>
): number | null {
  if (
    recipe.portionWeightGrams != null &&
    Number.isFinite(recipe.portionWeightGrams) &&
    recipe.portionWeightGrams > 0
  ) {
    return recipe.portionWeightGrams;
  }
  const fromPortion = parsePortionWeightGrams(recipe.portionSize);
  if (fromPortion != null) return fromPortion;
  return parsePortionWeightGrams(recipe.estimatedYield);
}

/** Price per 100 g from portion retail price and portion weight; null when weight is unknown. */
export function formatDeliUnitPricePer100gCad(
  portionRetailPrice: number,
  portionGrams: number
): string | null {
  if (!Number.isFinite(portionRetailPrice) || portionRetailPrice <= 0) return null;
  if (!Number.isFinite(portionGrams) || portionGrams <= 0) return null;
  const per100g = (portionRetailPrice / portionGrams) * 100;
  return per100g.toFixed(2);
}

export function deliLabelUnitPriceLine(
  recipe: Pick<
    RecipeFusionResult,
    'targetRetailPrice' | 'portionWeightGrams' | 'portionSize' | 'estimatedYield'
  >
): string | null {
  const grams = resolvePortionWeightGrams(recipe);
  if (grams == null) return null;
  const amount = formatDeliUnitPricePer100gCad(recipe.targetRetailPrice, grams);
  if (amount == null) return null;
  return `$${amount} / 100 g`;
}

export function canShowDeliUnitPrice(
  recipe: Pick<RecipeFusionResult, 'portionWeightGrams' | 'portionSize' | 'estimatedYield'>
): boolean {
  return resolvePortionWeightGrams(recipe) != null;
}