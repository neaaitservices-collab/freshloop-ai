import { formatFractionalCases, stockUnitLabel } from '@/lib/domains/receiving/yieldPricing';
import { catalogUnitFromLegacy } from '@/lib/domains/receiving/units';

export type PurchaseContainerNoun = {
  singular: string;
  plural: string;
};

const FALLBACK_PURCHASE: PurchaseContainerNoun = { singular: 'case', plural: 'cases' };
const FALLBACK_SELLABLE = 'units';

/** Units that stay the same in singular and plural on Overview. */
const INVARIANT_UNITS = new Set(['each', 'lb', 'lbs', 'kg', 'g', 'oz', 'ml', 'l']);

const PRICING_UNIT_SAVE_KEYS = new Set([
  'productType',
  'unitType',
  'packMeasureUnit',
  'yieldMeasureUnit',
  'packUnit',
  'yieldUnit',
  'retailUnit',
  'packUnitId',
  'yieldUnitId',
]);

function trimmedUnit(unit: string | null | undefined): string {
  return (unit ?? '').trim();
}

function pluralizeNoun(singular: string): string {
  const key = singular.toLowerCase();
  if (INVARIANT_UNITS.has(key)) return singular;
  if (singular.length > 1 && key.endsWith('s')) return singular;
  if (/(?:s|x|z|ch|sh)$/i.test(singular)) return `${singular}es`;
  return `${singular}s`;
}

/** Purchase-container noun for Overview. Missing pack unit falls back to case / cases. */
export function purchaseContainerNoun(packUnit: string | null | undefined): PurchaseContainerNoun {
  const raw = trimmedUnit(packUnit);
  if (!raw) return FALLBACK_PURCHASE;
  return { singular: raw, plural: pluralizeNoun(raw) };
}

/** Sellable unit for Overview. Prefer the Pricing split-into unit, then pack unit, then units. */
export function sellableUnitLabel(
  yieldUnit: string | null | undefined,
  packUnit?: string | null
): string {
  return trimmedUnit(yieldUnit) || trimmedUnit(packUnit) || FALLBACK_SELLABLE;
}

export function purchaseContainerCountLabel(
  countLabel: string,
  count: number,
  packUnit: string | null | undefined
): string {
  const noun = purchaseContainerNoun(packUnit);
  const word = Math.abs(count) === 1 ? noun.singular : noun.plural;
  return `${countLabel} ${word}`;
}

/**
 * Same label the Pricing tab Unit select shows (`Each (each)`, `Pound (lb)`).
 * Falls back to the stored pack unit when the catalog option is not loaded yet.
 */
export function overviewTypeLabelFromPricingUnit(
  packUnit: string | null | undefined,
  options: readonly { value: string; label: string }[]
): string {
  const raw = trimmedUnit(packUnit);
  if (!raw) return '';
  const exact = options.find((option) => option.value === raw);
  if (exact) return exact.label;
  const lower = raw.toLowerCase();
  const matched = options.find((option) => option.value.toLowerCase() === lower);
  return matched?.label ?? raw;
}

function replaceCaseWords(text: string, noun: PurchaseContainerNoun): string {
  return text.replace(/\bcases\b/g, noun.plural).replace(/\bcase\b/g, noun.singular);
}

function replaceSellableWords(
  text: string,
  sellable: string,
  noun: PurchaseContainerNoun
): string {
  return text
    .replace(/\bsellable units\b/g, sellable)
    .replace(/\bunits per case\b/g, `${sellable} per ${noun.singular}`);
}

/** Keep fractional case math; swap only the case / sellable unit words. */
export function formatFractionalPurchaseContainers(
  unitsOnHand: number,
  unitsPerCase: number,
  packUnit: string | null | undefined,
  yieldUnit?: string | null
): { primary: string; decimal: string; detail: string } {
  const formatted = formatFractionalCases(unitsOnHand, unitsPerCase);
  const noun = purchaseContainerNoun(packUnit);
  const sellable = sellableUnitLabel(yieldUnit, packUnit);
  return {
    primary: replaceCaseWords(formatted.primary, noun),
    decimal: formatted.decimal,
    detail: replaceCaseWords(replaceSellableWords(formatted.detail, sellable, noun), noun),
  };
}

/**
 * Phrase for "on-hand ___ fall" / "Partial ___ show".
 * Count nouns that do not pluralize (`each`) use "each counts".
 * Weight and volume units stay as the unit (`lb`, `kg`), never "lb counts".
 */
export function purchaseContainerCountPhrase(packUnit: string | null | undefined): string {
  const noun = purchaseContainerNoun(packUnit);
  if (noun.singular !== noun.plural) return noun.plural;
  if (noun.singular.toLowerCase() === 'each') return 'each counts';
  return noun.singular;
}

/**
 * Same stored-or-legacy measure Item Settings hydrates:
 * `row.packMeasureUnit?.trim() || catalogUnitFromLegacy(row.unitType)`.
 * Legacy `units` matches the Pricing catalog alias and reads as `each`.
 */
export function inventoryCardMeasureUnit(
  stored: string | null | undefined,
  unitType: string | null | undefined
): string {
  const raw = trimmedUnit(stored) || (trimmedUnit(unitType) ? catalogUnitFromLegacy(unitType ?? '') : '');
  if (!raw) return '';
  return raw.toLowerCase() === 'units' ? 'each' : raw;
}

/** Weight, volume, and count pack units are sold from a case, not as the pack noun. */
const INVENTORY_CARD_MEASURE_PACK_UNITS = new Set([
  'lb',
  'lbs',
  'kg',
  'g',
  'oz',
  'ml',
  'l',
  'quart',
  'pint',
  'each',
  'units',
  'pc',
  'dozen',
]);

/** Catalog card pack count. Missing pack unit falls back to case / cases. */
export function inventoryCardPackCountLabel(
  countLabel: string,
  count: number,
  packMeasureUnit: string | null | undefined
): string {
  const raw = trimmedUnit(packMeasureUnit);
  if (!raw || INVENTORY_CARD_MEASURE_PACK_UNITS.has(raw.toLowerCase())) {
    return purchaseContainerCountLabel(countLabel, count, null);
  }
  return purchaseContainerCountLabel(countLabel, count, packMeasureUnit);
}

/** Catalog card sellable unit. Missing yield falls back through legacy unitType. */
export function inventoryCardSellableUnitLabel(
  yieldMeasureUnit: string | null | undefined,
  unitType?: string | null
): string {
  if (!trimmedUnit(yieldMeasureUnit) && (unitType === 'LOAF' || unitType === 'TUB')) {
    return stockUnitLabel(unitType);
  }
  return sellableUnitLabel(inventoryCardMeasureUnit(yieldMeasureUnit, unitType) || null, null);
}

export function purchaseDecimalCaption(
  decimal: string,
  packUnit: string | null | undefined
): string {
  return `${decimal} ${purchaseContainerNoun(packUnit).singular} decimal`;
}

/** True when an Overview save payload would write a Pricing unit field. */
export function overviewSaveTouchesPricingUnit(keys: readonly string[]): boolean {
  return keys.some((key) => PRICING_UNIT_SAVE_KEYS.has(key));
}
