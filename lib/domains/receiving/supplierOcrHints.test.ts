import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SUPPLIER_OCR_HINTS_MAX_ENTRIES,
  formatSupplierOcrHintsPrompt,
  loadSupplierOcrHints,
  type SupplierOcrHint,
} from '@/lib/domains/receiving/supplierOcrHints';

test('formatSupplierOcrHintsPrompt returns empty for no hints', () => {
  assert.equal(formatSupplierOcrHintsPrompt([]), '');
});

test('formatSupplierOcrHintsPrompt formats code, printed name, and catalog', () => {
  const hints: SupplierOcrHint[] = [
    { code: 'AB-12', printedName: 'Hot House Tomatoes', productName: 'Tomatoes ON' },
    { code: null, printedName: 'Local Kale 24CT', productName: 'Kale Bunch' },
  ];
  const block = formatSupplierOcrHintsPrompt(hints);
  assert.match(block, /KNOWN ITEMS FOR THIS SUPPLIER/);
  assert.match(block, /\[AB-12\] Hot House Tomatoes -> Tomatoes ON/);
  assert.match(block, /Local Kale 24CT -> Kale Bunch/);
});

test('formatSupplierOcrHintsPrompt respects maxChars', () => {
  const hints: SupplierOcrHint[] = Array.from({ length: 40 }, (_, index) => ({
    code: `C${index}`,
    printedName: `Printed line description number ${index} with extra words`,
    productName: `Catalog product name ${index}`,
  }));
  const tight = formatSupplierOcrHintsPrompt(hints, 320);
  assert.ok(tight.length <= 320);
  assert.ok(tight.length > 0);
  const lines = tight.split('\n').filter((line) => line.startsWith('- '));
  assert.ok(lines.length < hints.length);
});

test('loadSupplierOcrHints returns [] for blank supplier id', async () => {
  assert.equal(SUPPLIER_OCR_HINTS_MAX_ENTRIES, 60);
  assert.deepEqual(await loadSupplierOcrHints(''), []);
  assert.deepEqual(await loadSupplierOcrHints('   '), []);
});