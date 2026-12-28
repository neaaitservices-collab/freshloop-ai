import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyNewSupplierPreset } from '@/lib/domains/receiving/newSupplierLines';
import {
  addedSupplierPill,
  newSupplierOnNote,
  planAfterSupplierCreated,
  showNewSupplierBanner,
  showNewSupplierToggle,
} from '@/lib/domains/receiving/oneStepNewSupplier';

test('showNewSupplierToggle: no supplier selected shows the checkbox', () => {
  assert.equal(showNewSupplierToggle({ supplierId: '', newSupplier: false }), false);
  assert.equal(showNewSupplierToggle({ supplierId: '   ', newSupplier: false }), false);
});

test('showNewSupplierToggle: saved supplier hides checkbox unless preset is on', () => {
  assert.equal(showNewSupplierToggle({ supplierId: 'sup_1', newSupplier: false }), false);
  assert.equal(showNewSupplierToggle({ supplierId: 'sup_1', newSupplier: true }), false);
  assert.equal(showNewSupplierToggle({ supplierId: '', newSupplier: true }), false);
});

test('showNewSupplierBanner is only for an unrecognized vendor with no supplier selected', () => {
  assert.equal(showNewSupplierBanner({ supplierId: '', vendorName: 'GSSBABABA' }), true);
  assert.equal(showNewSupplierBanner({ supplierId: 'sup_1', vendorName: 'GSSBABABA' }), false);
  assert.equal(showNewSupplierBanner({ supplierId: '', vendorName: '   ' }), false);
});

test('planAfterSupplierCreated enables preset only when not already on', () => {
  assert.deepEqual(planAfterSupplierCreated({ newSupplier: false }), { enablePreset: true });
  assert.deepEqual(planAfterSupplierCreated({ newSupplier: true }), { enablePreset: true });
});

test('newSupplierOnNote is null when off and explains undo when on', () => {
  assert.equal(newSupplierOnNote({ newSupplier: false }), null);
  const on = newSupplierOnNote({ newSupplier: true, vendorName: 'GSSBABABA' });
  assert.ok(on);
  assert.match(on, /Added GSSBABABA/);
  assert.equal(addedSupplierPill('GSSBABABA'), '✓ Added GSSBABABA');
});

test('one-step preset keeps strong catalog hits and only unmatched lines become create-new', () => {
  const lines = [
    { product_id: 'sku-strong', line_name: 'Headspace IPA', unit_cost: 12, case_pack_size: 6 },
    { product_id: '', line_name: 'Mystery Widget', unit_cost: 2, case_pack_size: 1 },
    { product_id: '', line_name: 'Credit adj', unit_cost: 0, quantity: -1 },
  ];
  const checks: Array<'none' | 'strong'> = ['strong', 'none', 'none'];
  const preset = applyNewSupplierPreset(lines, checks, true);
  assert.equal(preset[0]?.create_new, false);
  assert.equal(preset[0]?.catalog_pick, true);
  assert.equal(preset[1]?.create_new, true);
  assert.equal(preset[2]?.create_new, false);

  const reverted = applyNewSupplierPreset(preset, checks, false, lines);
  assert.deepEqual(reverted, lines.map((line) => ({ ...line })));
});

test('InvoicePageScanSheet wires addPrintedSupplier to planAfterSupplierCreated and setNewSupplierMode', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  const start = sheet.indexOf('const addPrintedSupplier');
  const end = sheet.indexOf('const movePage');
  assert.ok(start >= 0 && end > start);
  const block = sheet.slice(start, end);
  assert.match(block, /setSupplierId\(createdSupplier\.id\)/);
  assert.match(block, /onSupplierCreated\?\.\(createdSupplier\)/);
  assert.match(block, /planAfterSupplierCreated\(\{ newSupplier \}\)/);
  assert.match(block, /setNewSupplierMode\(true, createdSupplier\.name\)/);
  const errorReturn = block.indexOf('Could not add that supplier.');
  const setId = block.indexOf('setSupplierId(createdSupplier.id)');
  const setMode = block.indexOf('setNewSupplierMode(true, createdSupplier.name)');
  assert.ok(errorReturn >= 0 && errorReturn < setId && setId < setMode);
  const modeCount = sheet.match(/setNewSupplierMode\(true/g)?.length ?? 0;
  assert.equal(modeCount, 1);
});

test('InvoicePageScanSheet JSX orders SupplierSelect, toggle, and create button', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  assert.match(sheet, /showNewSupplierBanner\(\{ supplierId, vendorName: view\.vendorName \}\)/);
  assert.match(sheet, /addedSupplierPill\(addedSupplierName\)/);
  assert.doesNotMatch(sheet, /New supplier only suggests the toggle/);
  const supplierAt = sheet.indexOf('<SupplierSelect');
  const bannerAt = sheet.indexOf('showNewSupplierBanner({ supplierId, vendorName: view.vendorName })');
  const createAt = sheet.indexOf('<OcrSupplierCreateButton');
  assert.ok(supplierAt >= 0 && bannerAt > supplierAt && createAt > bannerAt);
});
