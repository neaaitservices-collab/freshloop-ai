/**
 * FreshLoop Square match review: a bundle suggestion renders even when the row
 * has no product name suggestion. Suggestions stay manual; this helper never
 * approves a match.
 */
export type BundleSuggestionVisibilityRow = {
  suggestions: readonly unknown[];
  bundleSuggestion?: { bundleId: string; name: string; componentCount: number } | null;
};

export function shouldRenderBundleSuggestion(
  bundleSuggestion: BundleSuggestionVisibilityRow['bundleSuggestion']
): boolean {
  return bundleSuggestion != null;
}

/** Show a suggested-match row when it has product hits or a bundle suggestion. */
export function shouldShowSuggestedMatchRow(row: BundleSuggestionVisibilityRow): boolean {
  return row.suggestions.length > 0 || shouldRenderBundleSuggestion(row.bundleSuggestion);
}
