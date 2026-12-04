import assert from 'node:assert/strict';
import test from 'node:test';
import {
  invoiceLineStrongCatalogMatch,
  rankCatalogCandidatesForInvoiceLine,
} from '@/lib/domains/receiving/invoiceLineReview';
import { applyNewSupplierPreset, suggestNewSupplier } from '@/lib/domains/receiving/newSupplierLines';

test('a catalog with no beers suggests nothing for an IPA line', () => {
  const catalog = [
    { id: 'blue', name: 'Blueberries' },
    { id: 'ban', name: 'Bananas' },
  ];
  assert.deepEqual(rankCatalogCandidatesForInvoiceLine('Headspace IPA', catalog), []);
  assert.equal(invoiceLineStrongCatalogMatch('Headspace IPA', catalog), null);
});

test('Headspace IPA 6pk is a strong match when that beer is in the catalog', () => {
  const catalog = [
    { id: 'blue', name: 'Blueberries' },
    { id: 'ipa', name: 'Headspace IPA' },
  ];
  const strong = invoiceLineStrongCatalogMatch('Headspace IPA 6pk', catalog);
  assert.ok(strong);
  assert.equal(strong.id, 'ipa');
  assert.equal(strong.name, 'Headspace IPA');
  assert.ok(strong.score >= 85);
});

test('supplier is only a tie-break when catalog scores are equal', () => {
  const catalog = [
    { id: 'other', name: 'Headspace IPA', supplier: 'Other Brewery' },
    { id: 'same', name: 'Headspace IPA', supplier: 'Headwaters' },
  ];
  const ranked = rankCatalogCandidatesForInvoiceLine('Headspace IPA', catalog, 2, 'Headwaters');
  assert.equal(ranked[0]?.id, 'same');
  assert.equal(ranked[0]?.score, ranked[1]?.score);
});

test('suggestNewSupplier never flips a toggle and stays off for a known supplier', () => {
  const suggestion = suggestNewSupplier({ vendorName: 'Harvest Gold', supplierKnown: false });
  assert.equal(suggestion.suggestToggle, true);
  assert.equal('enabled' in suggestion, false);
  assert.deepEqual(suggestNewSupplier({ vendorName: 'Harvest Gold', supplierKnown: true }), {
    suggestToggle: false,
  });
  assert.deepEqual(suggestNewSupplier({ vendorName: '   ', supplierKnown: false }), {
    suggestToggle: false,
  });
});

test('new-supplier preset changes only unmatched lines and reverts when turned off', () => {
  const lines = [
    {
      product_id: 'sku-1',
      line_name: 'Headspace IPA',
      unit_cost: 12,
      case_pack_size: 6,
      supplier: 'Dairy Brewing',
    },
    {
      product_id: '',
      line_name: 'Harvest Gold Lager',
      unit_cost: 11,
      case_pack_size: 4,
      supplier: 'Dairy Brewing',
    },
    {
      product_id: '',
      line_name: 'Blueberry',
      unit_cost: 3,
      case_pack_size: 12,
      supplier: 'Harvest',
    },
    {
      product_id: '',
      line_name: 'Mystery Widget',
      unit_cost: 2,
      case_pack_size: 1,
      supplier: 'Harvest',
    },
  ];
  const strongByLine = [false, false, true, false];
  const preset = applyNewSupplierPreset(lines, strongByLine, true);
  assert.equal(preset[0]?.create_new, false);
  assert.equal(preset[0]?.catalog_pick, true);
  assert.equal(preset[1]?.create_new, true);
  assert.equal(preset[1]?.department, 'BEER_ALCOHOL');
  assert.equal(preset[1]?.department_assumed, false);
  assert.equal(preset[1]?.line_name, 'Harvest Gold Lager');
  assert.equal(preset[1]?.case_pack_size, 4);
  assert.equal(preset[1]?.unit_cost, 11);
  assert.equal(preset[2]?.create_new, false);
  assert.equal(preset[2]?.catalog_pick, true);
  assert.equal(preset[3]?.create_new, true);
  assert.equal(preset[3]?.department_assumed, true);
  assert.equal(preset[3]?.department, undefined);

  const reverted = applyNewSupplierPreset(preset, strongByLine, false, lines);
  assert.equal(reverted[1]?.create_new, undefined);
  assert.equal(reverted[1]?.department, undefined);
  assert.equal(reverted[3]?.create_new, undefined);
  assert.deepEqual(reverted, lines.map((line) => ({ ...line })));
});

test('new-supplier preset waits for a resolved check and leaves pending or failed lines flagged', () => {
  const lines = [
    { product_id: '', line_name: 'Harvest Gold Lager', unit_cost: 11, case_pack_size: 4 },
    { product_id: '', line_name: 'Headspace IPA', unit_cost: 9, case_pack_size: 6 },
    { product_id: '', line_name: 'Holiday Stout', unit_cost: 8, case_pack_size: 4 },
    { product_id: '', line_name: 'Blueberry', unit_cost: 3, case_pack_size: 12 },
  ];
  const preset = applyNewSupplierPreset(lines, ['pending', 'none', 'failed', 'strong'], true);
  assert.equal(preset[0]?.create_new, false);
  assert.equal(preset[0]?.catalog_pick, true);
  assert.equal(preset[1]?.create_new, true);
  assert.equal(preset[1]?.department, 'BEER_ALCOHOL');
  assert.equal(preset[2]?.create_new, false);
  assert.equal(preset[2]?.catalog_pick, true);
  assert.equal(preset[3]?.create_new, false);
  assert.equal(preset[3]?.catalog_pick, true);
});
