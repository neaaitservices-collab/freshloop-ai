import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildInStoreUpcA,
  generateInStoreBarcodeCandidate,
  upcACheckDigit,
} from '@/lib/domains/catalog/inStoreBarcode';

describe('inStoreBarcode', () => {
  test('check digit matches GS1 example', () => {
    assert.equal(upcACheckDigit('03600029145'), 2);
    assert.equal(buildInStoreUpcA('03600029145'), '036000291452');
  });

  test('generated codes use prefix 2', () => {
    const code = generateInStoreBarcodeCandidate();
    assert.match(code, /^2\d{11}$/);
    const payload = code.slice(0, 11);
    assert.equal(code[11], String(upcACheckDigit(payload)));
  });
});