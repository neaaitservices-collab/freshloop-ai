import { identityTokens, normalizeProductNameForMatch } from '@/lib/domains/inventory/productMatching';

const WEAK_TOKENS = new Set([
  'large',
  'lg',
  'small',
  'sm',
  'medium',
  'md',
  'xl',
  'xxl',
  'jumbo',
  'baby',
  'mini',
  'each',
  'bunch',
  'ct',
  'pk',
  'pack',
]);

/** Strip pack/count noise; size words stay in the string but score weakly. */
export function normalizePosNameForSuggest(raw: string): string {
  let value = normalizeProductNameForMatch(raw);
  value = value.replace(/\b\d+\s*ct\b/gi, ' ');
  value = value.replace(/\b\d+ct\b/gi, ' ');
  value = value.replace(/\b\d+\s*pk\b/gi, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return value;
}

function tokenWeight(token: string): number {
  if (WEAK_TOKENS.has(token)) return 0.25;
  if (/^\d+$/.test(token)) return 0.15;
  return 1;
}

export function scorePosNameSimilarity(posName: string, catalogName: string): number {
  const posTokens = identityTokens(posName);
  const catalogTokens = identityTokens(catalogName);
  if (posTokens.length === 0 || catalogTokens.length === 0) return 0;

  const catalogSet = new Set(catalogTokens);
  let matchedWeight = 0;
  let posWeight = 0;
  for (const token of posTokens) {
    const w = tokenWeight(token);
    posWeight += w;
    if (catalogSet.has(token)) matchedWeight += w;
  }

  let reverseWeight = 0;
  let catalogWeight = 0;
  for (const token of catalogTokens) {
    const w = tokenWeight(token);
    catalogWeight += w;
    if (posTokens.includes(token)) reverseWeight += w;
  }

  const posCoverage = posWeight > 0 ? matchedWeight / posWeight : 0;
  const catalogCoverage = catalogWeight > 0 ? reverseWeight / catalogWeight : 0;
  const compactPos = normalizePosNameForSuggest(posName).replace(/\s+/g, '');
  const compactCatalog = normalizePosNameForSuggest(catalogName).replace(/\s+/g, '');
  const compactBonus =
    compactPos.length >= 3 &&
    compactCatalog.length >= 3 &&
    (compactCatalog.includes(compactPos) || compactPos.includes(compactCatalog))
      ? 0.15
      : 0;

  return Math.min(1, (posCoverage * 0.65 + catalogCoverage * 0.35 + compactBonus));
}

export const POS_NAME_SUGGEST_THRESHOLD = 0.42;

export type NameSuggestHit = { productId: string; name: string; score: number };

export function rankCatalogNameSuggestions(input: {
  posName: string;
  catalog: readonly { id: string; name: string }[];
  limit?: number;
}): NameSuggestHit[] {
  const limit = input.limit ?? 3;
  const scored: NameSuggestHit[] = [];
  for (const row of input.catalog) {
    const score = scorePosNameSimilarity(input.posName, row.name);
    if (score < POS_NAME_SUGGEST_THRESHOLD) continue;
    scored.push({ productId: row.id, name: row.name, score: Number(score.toFixed(3)) });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, limit);
}