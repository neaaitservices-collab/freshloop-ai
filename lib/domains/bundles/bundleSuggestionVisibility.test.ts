import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  shouldRenderBundleSuggestion,
  shouldShowSuggestedMatchRow,
} from '@/lib/domains/bundles/bundleSuggestionVisibility';

const bundleSuggestion = { bundleId: 'bundle-1', name: 'Salad kit', componentCount: 3 };
const productHit = { productId: 'p1', name: 'Romaine lettuce', score: 0.9 };

test('FreshLoop bundle suggestion shows when the row has no product suggestion', () => {
  const row = { suggestions: [], bundleSuggestion };
  assert.equal(shouldShowSuggestedMatchRow(row), true);
  assert.equal(shouldRenderBundleSuggestion(row.bundleSuggestion), true);
});

test('FreshLoop product-suggestion rows still show, with or without a bundle suggestion', () => {
  assert.equal(shouldShowSuggestedMatchRow({ suggestions: [productHit] }), true);
  assert.equal(
    shouldShowSuggestedMatchRow({ suggestions: [productHit], bundleSuggestion: null }),
    true
  );
  assert.equal(
    shouldShowSuggestedMatchRow({ suggestions: [productHit], bundleSuggestion }),
    true
  );
  assert.equal(shouldRenderBundleSuggestion(null), false);
  assert.equal(shouldRenderBundleSuggestion(undefined), false);
});

test('FreshLoop suggested-match rows with neither product nor bundle stay hidden', () => {
  assert.equal(shouldShowSuggestedMatchRow({ suggestions: [], bundleSuggestion: null }), false);
  assert.equal(shouldShowSuggestedMatchRow({ suggestions: [] }), false);
});

test('FreshLoop POS modal uses the suggestion helper and still requires Approve', () => {
  const modal = readFileSync('components/features/admin/PosConnectionModal.tsx', 'utf8');
  assert.match(modal, /shouldShowSuggestedMatchRow/);
  assert.match(modal, /shouldRenderBundleSuggestion/);
  assert.match(modal, /Approve/);
  assert.match(modal, /saveBundleMatch/);
  assert.doesNotMatch(modal, /auto-?approve/i);
  assert.match(modal, /Name suggestions never auto-link/);
});
