import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogDuplicateScore,
  claimPurchaseProduct,
  identityTokens,
  matchProduct,
  matchProductWithScore,
  scoreProductMatch,
  selectInvoiceCatalogProduct,
  selectPurchaseProductByName,
} from '@/lib/domains/inventory/productMatching';

const catalog = [
  { id: '1', name: 'AVOCADO-MEX HASS 32' },
  { id: '2', name: 'Avocados Hass' },
  { id: '3', name: 'BLACKBERRIES 1/2 PINTS' },
  { id: '4', name: 'Blackberries (170g)' },
  { id: '5', name: '10LB GOLDEN BEETS PRODUCT OF CANADA CANADA NO.1' },
  { id: '6', name: 'Golden Beets' },
];

test('invoice avocados match the readable Hass SKU, not the pack-coded duplicate', () => {
  const match = matchProduct('Avocados Hass (Mexico) — 36 ct case', catalog);
  assert.equal(match?.id, '2');
});

test('ALL CAPS avocado invoice lines still resolve to Hass avocados', () => {
  const match = matchProduct('AVOCADO-MEX HASS 48', catalog);
  assert.ok(match?.name.toLowerCase().includes('avocado') || match?.name.toLowerCase().includes('hass'));
  assert.equal(match?.id, '2');
});

test('blackberry naming variants converge on one catalog row', () => {
  const a = matchProduct('BLACKBERRIES 1/2 PINTS', catalog);
  const b = matchProduct('Blackberries 170g tub', catalog);
  assert.equal(a?.id, b?.id);
});

test('beets ignore weight prefix on invoice', () => {
  const match = matchProduct('10LB GOLDEN BEETS PRODUCT OF CANADA', catalog);
  assert.ok(match?.name.toLowerCase().includes('beet'));
});

test('pack weight prefixes do not block produce matches', () => {
  const catalog = [{ id: 'c', name: '15KG CLEMENTINES' }];
  const match = matchProduct('15KG CLEMENTINES', catalog);
  assert.equal(match?.id, 'c');
  const tokens = identityTokens('15KG CLEMENTINES');
  assert.ok(!tokens.some((t) => /^\d+kg$/.test(t)));
});

test('unrelated items do not match', () => {
  assert.equal(scoreProductMatch('Whole Heavy Cream 40%', 'Avocados Hass'), 0);
});

test('a short invoice name does not bind to a longer catalog SKU', () => {
  assert.ok(scoreProductMatch('Red Pepper', 'Red Pepper Hummus') <= 50);
  assert.equal(matchProduct('Red Pepper', [{ id: 'hummus', name: 'Red Pepper Hummus' }]), null);
  assert.equal(
    matchProduct('Red Pepper', [
      { id: 'pepper', name: 'Red Pepper' },
      { id: 'hummus', name: 'Red Pepper Hummus' },
    ])?.id,
    'pepper'
  );
  assert.equal(matchProduct('Dill', [{ id: 'pickles', name: 'Dill Pickles' }]), null);
  assert.equal(matchProduct('Organic Bananas', [{ id: 'chips', name: 'Banana Chips' }]), null);
});

test('a new purchase reuses the same normalized name in this catalog', () => {
  const catalog = [
    { id: 'chips', name: 'Banana Chips' },
    { id: 'bananas', name: 'Organic Bananas' },
  ];
  assert.equal(selectPurchaseProductByName('organic bananas', catalog)?.id, 'bananas');
  assert.equal(selectPurchaseProductByName('ORGANIC BANANAS', catalog)?.id, 'bananas');
  assert.equal(matchProduct('Organic Bananas', [{ id: 'chips', name: 'Banana Chips' }]), null);
});

test('a create-new claim uses the exact normalized name and skips a fuzzy neighbor', () => {
  const catalog = [{ id: 'ipa', name: 'Headspace IPA' }];
  const fuzzy = claimPurchaseProduct('Headspace Pale', catalog, () => 'new-fuzzy');
  assert.equal(fuzzy.created, true);
  assert.notEqual(fuzzy.id, 'ipa');
  const exact = claimPurchaseProduct(' headspace ipa ', catalog, () => 'new-exact', { exactName: true });
  assert.equal(exact.created, false);
  assert.equal(exact.id, 'ipa');
});

test('two new lines with the same name claim one product', () => {
  const catalog: { id: string; name: string }[] = [];
  let n = 0;
  const first = claimPurchaseProduct('Eshallots', catalog, () => `id-${(n += 1)}`);
  const second = claimPurchaseProduct(' eshallots ', catalog, () => `id-${(n += 1)}`);
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.id, first.id);
  assert.equal(catalog.length, 1);
  assert.equal(claimPurchaseProduct('Eshallots', catalog, () => `id-${(n += 1)}`).id, first.id);
});

test('fuzzy match reports the runner-up score', () => {
  const hit = matchProductWithScore('Golden Beets', [
    { id: 'a', name: 'Golden Beets' },
    { id: 'b', name: 'Golden Beet' },
  ]);
  assert.equal(hit?.product.id, 'a');
  assert.equal(hit?.score, 100);
  assert.equal(hit?.runnerUpScore, 100);
});

test('LEMONS ties use the lowest id and warn', () => {
  const warnings: string[] = [];
  const chosen = selectInvoiceCatalogProduct(
    'LEMONS',
    [
      { id: 'b-lemons', name: 'Lemons' },
      { id: 'a-lemons', name: 'LEMONS' },
    ],
    (message) => warnings.push(message)
  );
  assert.equal(chosen?.id, 'a-lemons');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /tie/);
});

test('a blank invoice name does not match a catalog row', () => {
  assert.equal(selectInvoiceCatalogProduct('   ', [{ id: 'a', name: 'Lemons' }]), null);
});

test('catalog duplicate score rejects substring false friends', () => {
  assert.equal(catalogDuplicateScore('DILL', 'GRANADILLA-COL 2.5KG'), 0);
  assert.equal(catalogDuplicateScore('Granola - Lemon Poppyseed', 'LEMONS 75'), 0);
  assert.ok(catalogDuplicateScore('Avocados Hass', 'AVOCADO-MEX HASS 32') >= 85);
});
