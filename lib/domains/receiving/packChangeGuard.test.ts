import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectPackSizeMismatch,
  unitCostRoundsToZero,
} from '@/lib/domains/receiving/packChangeGuard';

test('detectPackSizeMismatch flags a saved pack of 25 against an incoming pack of 20', () => {
  const mismatch = detectPackSizeMismatch({
    productId: 'prod-1',
    productName: 'Roma tomatoes',
    savedReceivePackSize: 25,
    savedCasePackSize: 25,
    incomingPackSize: 20,
  });
  assert.deepEqual(mismatch, {
    productId: 'prod-1',
    productName: 'Roma tomatoes',
    savedPackSize: 25,
    incomingPackSize: 20,
  });
});

test('detectPackSizeMismatch returns null when packs match or the guard is skipped', () => {
  assert.equal(
    detectPackSizeMismatch({
      productId: 'prod-1',
      productName: 'Roma tomatoes',
      savedReceivePackSize: 25,
      incomingPackSize: 25,
    }),
    null
  );
  assert.equal(
    detectPackSizeMismatch({
      productId: 'prod-1',
      productName: 'Roma tomatoes',
      savedReceivePackSize: 25,
      incomingPackSize: 20,
      catalogCreateNew: true,
    }),
    null
  );
  assert.equal(
    detectPackSizeMismatch({
      productId: 'prod-1',
      productName: 'Roma tomatoes',
      savedReceivePackSize: 25,
      incomingPackSize: 20,
      preserveCasePack: true,
    }),
    null
  );
});

test('unitCostRoundsToZero catches a positive cost that stores as $0.0000', () => {
  assert.equal(unitCostRoundsToZero(10, 10 / 300_000), true);
  assert.equal(unitCostRoundsToZero(10, 10 / 100), false);
  assert.equal(unitCostRoundsToZero(0, 0), false);
});
