import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CatalogUnitRecord } from '@/lib/domains/catalog/unitCatalog';
import {
  assertUnitPickersAligned,
  invoiceLineUnitPickerOptions,
  pricingYieldUnitPickerOptions,
  receiveScreenUnitPickerOptions,
} from '@/lib/domains/receiving/unitPickers';

const sampleCatalog: CatalogUnitRecord[] = [
  {
    id: '1',
    name: 'Each',
    abbreviation: 'each',
    dimension: 'count',
    factorToBase: 1,
    archived: false,
  },
  {
    id: '2',
    name: 'Pound',
    abbreviation: 'lb',
    dimension: 'weight',
    factorToBase: 453.592,
    archived: false,
  },
];

test('pricing, receive, and invoice unit pickers stay identical', () => {
  assert.equal(assertUnitPickersAligned(sampleCatalog), true);
  const pricing = pricingYieldUnitPickerOptions(sampleCatalog).map((row) => row.value);
  const receive = receiveScreenUnitPickerOptions(sampleCatalog).map((row) => row.value);
  const invoice = invoiceLineUnitPickerOptions(sampleCatalog).map((row) => row.value);
  assert.deepEqual(pricing, receive);
  assert.deepEqual(receive, invoice);
});