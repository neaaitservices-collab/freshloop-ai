import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyNewSupplierPreset } from '@/lib/domains/receiving/newSupplierLines';
import {
  newSupplierOnNote,
  planAfterSupplierCreated,
  showNewSupplierToggle,
} from '@/lib/domains/receiving/oneStepNewSupplier';

test('showNewSupplierToggle: no supplier selected shows the checkbox', () => {
  assert.equal(showNewSupplierToggle({ supplierId: '', newSupplier: false }), true);
  assert.equal(showNewSupplierToggle({ supplierId: '   ', newSupplier: false }), true);
});

test('showNewSupplierToggle: saved supplier hides checkbox unless preset is on', () => {
  assert.equal(showNewSupplierToggle({ supplierId: 'sup_1', newSupplier: false }), false);
  assert.equal(showNewSupplierToggle({ supplierId: 'sup_1', newSupplier: true }), true);
  assert.equal(showNewSupplierToggle({ supplierId: '', newSupplier: true }), true);
});

test('planAfterSupplierCreated enables preset only when not already on', () => {
  assert.deepEqual(planAfterSupplierCreated({ newSupplier: false }), { enablePreset: true });
  assert.deepEqual(planAfterSupplierCreated({ newSupplier: true }), { enablePreset: false });
});

test('newSupplierOnNote is null when off and explains undo when on', () => {
  assert.equal(newSupplierOnNote({ newSupplier: false }), null);
  const on = newSupplierOnNote({ newSupplier: true });
  assert.ok(on);
  assert.match(on, /New supplier is on/);
  assert.match(on, /Untick New supplier to undo/);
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
  assert.match(block, /setSupplierId\(json\.supplier\.id\)/);
  assert.match(block, /onSupplierCreated\?\.\(json\.supplier\)/);
  assert.match(block, /planAfterSupplierCreated\(\{ newSupplier \}\)/);
  assert.match(block, /setNewSupplierMode\(true, json\.supplier\.name\)/);
  const errorReturn = block.indexOf('Could not add that supplier.');
  const setId = block.indexOf('setSupplierId(json.supplier.id)');
  const setMode = block.indexOf('setNewSupplierMode(true, json.supplier.name)');
  assert.ok(errorReturn >= 0 && errorReturn < setId && setId < setMode);
  const modeCount = sheet.match(/setNewSupplierMode\(true/g)?.length ?? 0;
  assert.equal(modeCount, 1);
});

test('InvoicePageScanSheet JSX orders SupplierSelect, toggle, and create button', () => {
  const sheet = readFileSync('components/features/receive/InvoicePageScanSheet.tsx', 'utf8');
  assert.match(sheet, /showNewSupplierToggle\(\{ supplierId, newSupplier \}\)/);
  assert.match(sheet, /newSupplierOnNote\(\{ newSupplier \}\)/);
  const supplierAt = sheet.indexOf('<SupplierSelect');
  const toggleAt = sheet.indexOf('showNewSupplierToggle({ supplierId, newSupplier })');
  const createAt = sheet.indexOf('<OcrSupplierCreateButton');
  assert.ok(supplierAt >= 0 && toggleAt > supplierAt && createAt > toggleAt);
});